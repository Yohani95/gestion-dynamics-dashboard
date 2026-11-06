import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import type { InstanceId } from "@/lib/instances";
import {
  pickingBannerLabel,
  type PickingBannerCode,
  type PickingRejectionRow,
  type PickingReport,
  type PickingStatusRow,
  type PickingStoreRow,
  type PickingTotals,
} from "./pickingTypes";

const REQUIRED_ORDER_COLUMNS = [
  "Estadopedido",
  "shipping_status",
  "FechaHoraAsignacion",
  "FechaHoraPreparacion",
  "FechaHoraRetiroOperador",
  "FechaHoraCarga",
  "ObservacionRechazo",
  "Cod_TiendaPreparacion",
  "Id_Pedido_Origen",
  "buy_order",
] as const;

const REQUIRED_LINE_COLUMNS = [
  "Cod_Pedido",
  "EstiloColorTalla",
  "Cantidad",
  "Cantidad_Aceptadas",
  "Cantidad_Rechazo",
  "EstadoProducto",
  "Cod_Motivo",
] as const;

type BannerScope = {
  code: PickingBannerCode;
  match: string;
  mode: "exact" | "like";
};

const BANNER_SCOPES: BannerScope[] = [
  { code: "THELINE", match: "International", mode: "exact" },
  { code: "HIT", match: "HIT SA", mode: "exact" },
  { code: "COMERCIALIZADORA", match: "Comercializadora", mode: "exact" },
  { code: "ANDPAC", match: "%SALTY%", mode: "like" },
];

type OrderFact = {
  banner: PickingBannerCode;
  store: string;
  status: string;
  decision: string;
  acceptMinutes: number | null;
  rejectMinutes: number | null;
  pickupMinutes: number | null;
  hasLineReject: boolean;
};

const REJECTION_LIMIT = 2000;

function nextDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, date));
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  return cursor.toISOString().slice(0, 10);
}

/** Gestión guarda la hora de Chile sin zona. El driver la trata como componentes UTC. */
function sqlDay(day: string) {
  return new Date(`${day}T00:00:00.000Z`);
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function average(values: number[]) {
  if (!values.length) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return Math.round(total / values.length);
}

function asBanner(value: unknown): PickingBannerCode | null {
  const code = String(value ?? "").trim().toUpperCase();
  if (code === "THELINE" || code === "HIT" || code === "COMERCIALIZADORA" || code === "ANDPAC") {
    return code;
  }
  return null;
}

function asText(value: unknown, fallback = "") {
  const text = value == null ? "" : String(value).trim();
  return text || fallback;
}

function asMinutes(value: unknown) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  return Math.round(minutes);
}

function asCount(value: unknown) {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function emptyTotals(): PickingTotals {
  return {
    orders: 0,
    accepted: 0,
    rejected: 0,
    partial: 0,
    acceptCount: 0,
    acceptMedianMinutes: null,
    acceptAvgMinutes: null,
    pickupCount: 0,
    pickupMedianMinutes: null,
    pickupAvgMinutes: null,
    rejectedWithoutTime: 0,
  };
}

async function missingColumns(pool: sql.ConnectionPool, table: string, columns: readonly string[]) {
  const request = pool.request();
  const selects = columns.map((column, index) => {
    request.input(`col${index}`, sql.NVarChar(128), column);
    return `COL_LENGTH('${table}', @col${index}) AS c${index}`;
  });
  const result = await request.query(prefixSqlBatch(`SELECT ${selects.join(", ")}`));
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  return columns.filter((_, index) => row?.[`c${index}`] == null);
}

function bindEmpresaFilter(request: sql.Request, scopes: BannerScope[]) {
  const exact = scopes.filter((item) => item.mode === "exact");
  const like = scopes.filter((item) => item.mode === "like");
  const parts: string[] = [];
  exact.forEach((item, index) => {
    request.input(`emp${index}`, sql.NVarChar(120), item.match);
    request.input(`code${index}`, sql.NVarChar(32), item.code);
    parts.push(`WHEN @emp${index} THEN @code${index}`);
  });
  const bannerSql = exact.length ? `CASE E.Descripcion ${parts.join(" ")} END` : "CAST(NULL AS nvarchar(32))";
  const filters: string[] = [];
  if (exact.length) {
    filters.push(`E.Descripcion IN (${exact.map((_, index) => `@emp${index}`).join(", ")})`);
  }
  like.forEach((item, index) => {
    request.input(`like${index}`, sql.NVarChar(120), item.match);
    request.input(`likeCode${index}`, sql.NVarChar(32), item.code);
    filters.push(`E.Descripcion LIKE @like${index}`);
  });
  const likeBanner = like.length ? "@likeCode0" : bannerSql;
  const bannerExpr = exact.length && !like.length ? bannerSql : like.length && !exact.length ? likeBanner : bannerSql;
  return {
    whereSql: filters.join(" OR "),
    bannerSql: bannerExpr,
  };
}

async function loadOrders(pool: sql.ConnectionPool, from: string, toExclusive: string, scopes: BannerScope[]) {
  const request = pool.request();
  request.input("From", sql.DateTime, sqlDay(from));
  request.input("ToExclusive", sql.DateTime, sqlDay(toExclusive));
  const { whereSql, bannerSql } = bindEmpresaFilter(request, scopes);
  const result = await request.query(prefixSqlBatch(`
    WITH Ventana AS (
      SELECT
        O.Cod_Pedido,
        ${bannerSql} AS Banner,
        COALESCE(NULLIF(T.Descripcion, ''), N'Sin tienda') AS StoreName,
        COALESCE(NULLIF(P.Descripcion, ''), N'Sin estado') AS StatusName,
        UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) AS DecisionCode,
        CASE
          WHEN UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) = 'A'
            AND O.FechaHoraAsignacion > CAST('20000101' AS datetime)
            AND O.FechaHoraAsignacion >= O.FechaHoraCarga
          THEN DATEDIFF(MINUTE, O.FechaHoraCarga, O.FechaHoraAsignacion)
        END AS AcceptMinutes,
        CASE
          WHEN UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) = 'R'
            AND O.FechaHoraAsignacion > CAST('20000101' AS datetime)
            AND O.FechaHoraAsignacion >= O.FechaHoraCarga
          THEN DATEDIFF(MINUTE, O.FechaHoraCarga, O.FechaHoraAsignacion)
        END AS RejectMinutes,
        CASE
          WHEN O.FechaHoraRetiroOperador > CAST('20000101' AS datetime)
            AND O.FechaHoraPreparacion > CAST('20000101' AS datetime)
            AND O.FechaHoraRetiroOperador >= O.FechaHoraPreparacion
          THEN DATEDIFF(MINUTE, O.FechaHoraPreparacion, O.FechaHoraRetiroOperador)
        END AS PickupMinutes
      FROM dbo.Ges_EcoOrders O WITH (NOLOCK)
      LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK) ON T.Cod_Tienda = O.Cod_TiendaPreparacion
      LEFT JOIN dbo.Ges_Empresas E WITH (NOLOCK) ON E.Cod_Empresa = T.Cod_Empresa
      LEFT JOIN dbo.Ges_Parametros P WITH (NOLOCK)
        ON P.Cod_Parametro = TRY_CONVERT(uniqueidentifier, O.shipping_status)
        AND P.Tipo = 'ET'
      WHERE O.FechaHoraCarga >= @From
        AND O.FechaHoraCarga < @ToExclusive
        AND (${whereSql})
    )
    SELECT
      V.Banner,
      V.StoreName,
      V.StatusName,
      V.DecisionCode,
      V.AcceptMinutes,
      V.RejectMinutes,
      V.PickupMinutes,
      CASE WHEN R.Cod_Pedido IS NULL THEN 0 ELSE 1 END AS HasLineReject
    FROM Ventana V
    LEFT JOIN (
      SELECT DISTINCT P.Cod_Pedido
      FROM dbo.Ges_EcoOrder_Product P WITH (NOLOCK)
      INNER JOIN Ventana V2 ON V2.Cod_Pedido = P.Cod_Pedido
      WHERE ISNULL(P.Cantidad_Rechazo, 0) > 0 OR P.EstadoProducto = 'R'
    ) R ON R.Cod_Pedido = V.Cod_Pedido;
  `));
  return (result.recordset as Array<Record<string, unknown>>).flatMap((row) => {
    const banner = asBanner(row.Banner);
    if (!banner) return [];
    const fact: OrderFact = {
      banner,
      store: asText(row.StoreName, "Sin tienda"),
      status: asText(row.StatusName, "Sin estado"),
      decision: asText(row.DecisionCode).toUpperCase(),
      acceptMinutes: asMinutes(row.AcceptMinutes),
      rejectMinutes: asMinutes(row.RejectMinutes),
      pickupMinutes: asMinutes(row.PickupMinutes),
      hasLineReject: Number(row.HasLineReject) === 1,
    };
    return [fact];
  });
}

async function loadRejections(pool: sql.ConnectionPool, from: string, toExclusive: string, scopes: BannerScope[]) {
  const request = pool.request();
  request.input("From", sql.DateTime, sqlDay(from));
  request.input("ToExclusive", sql.DateTime, sqlDay(toExclusive));
  request.input("Limit", sql.Int, REJECTION_LIMIT);
  const { whereSql, bannerSql } = bindEmpresaFilter(request, scopes);
  const result = await request.query(prefixSqlBatch(`
    SELECT TOP (@Limit)
      ${bannerSql} AS Banner,
      COALESCE(
        NULLIF(CONVERT(nvarchar(100), O.Id_Pedido_Origen), ''),
        NULLIF(CONVERT(nvarchar(100), O.buy_order), ''),
        CONVERT(nvarchar(100), O.Cod_Pedido)
      ) AS OrderId,
      COALESCE(NULLIF(T.Descripcion, ''), N'Sin tienda') AS StoreName,
      CASE WHEN UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) = 'R' THEN N'total' ELSE N'partial' END AS RejectKind,
      COALESCE(P.EstiloColorTalla, N'') AS Sku,
      ISNULL(P.Cantidad, 0) AS Quantity,
      ISNULL(P.Cantidad_Aceptadas, 0) AS AcceptedQty,
      ISNULL(P.Cantidad_Rechazo, 0) AS RejectedQty,
      NULLIF(M.Descripcion, '') AS Reason,
      CONVERT(varchar(19), O.FechaHoraCarga, 126) AS LoadedAt,
      CASE
        WHEN UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) = 'R'
          AND O.FechaHoraAsignacion > CAST('20000101' AS datetime)
          AND O.FechaHoraAsignacion >= O.FechaHoraCarga
        THEN DATEDIFF(MINUTE, O.FechaHoraCarga, O.FechaHoraAsignacion)
      END AS RejectMinutes
    FROM dbo.Ges_EcoOrders O WITH (NOLOCK)
    INNER JOIN dbo.Ges_EcoOrder_Product P WITH (NOLOCK) ON P.Cod_Pedido = O.Cod_Pedido
    LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK) ON T.Cod_Tienda = O.Cod_TiendaPreparacion
    LEFT JOIN dbo.Ges_Empresas E WITH (NOLOCK) ON E.Cod_Empresa = T.Cod_Empresa
    LEFT JOIN dbo.Ges_Parametros M WITH (NOLOCK) ON M.Cod_Parametro = P.Cod_Motivo
    WHERE O.FechaHoraCarga >= @From
      AND O.FechaHoraCarga < @ToExclusive
      AND (${whereSql})
      AND (
        UPPER(LTRIM(RTRIM(COALESCE(O.Estadopedido, '')))) = 'R'
        OR ISNULL(P.Cantidad_Rechazo, 0) > 0
        OR P.EstadoProducto = 'R'
      )
    ORDER BY O.FechaHoraCarga DESC, OrderId, P.EstiloColorTalla;
  `));
  return (result.recordset as Array<Record<string, unknown>>).flatMap((row) => {
    const banner = asBanner(row.Banner);
    if (!banner) return [];
    const kind = String(row.RejectKind) === "total" ? "total" : "partial";
    const item: PickingRejectionRow = {
      banner,
      bannerLabel: pickingBannerLabel(banner),
      orderId: asText(row.OrderId, "Sin número"),
      store: asText(row.StoreName, "Sin tienda"),
      kind,
      sku: asText(row.Sku),
      quantity: asCount(row.Quantity),
      acceptedQty: asCount(row.AcceptedQty),
      rejectedQty: asCount(row.RejectedQty),
      reason: asText(row.Reason) || null,
      loadedAt: asText(row.LoadedAt),
      rejectMinutes: kind === "total" ? asMinutes(row.RejectMinutes) : null,
    };
    return [item];
  });
}

function summarize(orders: OrderFact[]): Pick<PickingReport, "totals" | "statuses" | "stores"> {
  const acceptMinutes: number[] = [];
  const pickupMinutes: number[] = [];
  const totals = emptyTotals();
  const statusCounts = new Map<string, number>();
  const storeBuckets = new Map<string, { row: PickingStoreRow; accept: number[]; pickup: number[] }>();

  for (const order of orders) {
    totals.orders += 1;
    const accepted = order.decision === "A";
    const rejected = order.decision === "R";
    const partial = accepted && order.hasLineReject;
    if (accepted) totals.accepted += 1;
    if (rejected) totals.rejected += 1;
    if (partial) totals.partial += 1;
    if (rejected && order.rejectMinutes == null) totals.rejectedWithoutTime += 1;
    if (order.acceptMinutes != null) acceptMinutes.push(order.acceptMinutes);
    if (order.pickupMinutes != null) pickupMinutes.push(order.pickupMinutes);
    statusCounts.set(order.status, (statusCounts.get(order.status) ?? 0) + 1);

    const key = `${order.banner}|${order.store}`;
    let bucket = storeBuckets.get(key);
    if (!bucket) {
      bucket = {
        row: {
          banner: order.banner,
          bannerLabel: pickingBannerLabel(order.banner),
          store: order.store,
          orders: 0,
          accepted: 0,
          rejected: 0,
          partial: 0,
          rejectedWithoutTime: 0,
          rejectRate: 0,
          acceptCount: 0,
          acceptMedianMinutes: null,
          acceptAvgMinutes: null,
          pickupCount: 0,
          pickupMedianMinutes: null,
          pickupAvgMinutes: null,
        },
        accept: [],
        pickup: [],
      };
      storeBuckets.set(key, bucket);
    }
    bucket.row.orders += 1;
    if (accepted) bucket.row.accepted += 1;
    if (rejected) bucket.row.rejected += 1;
    if (partial) bucket.row.partial += 1;
    if (rejected && order.rejectMinutes == null) bucket.row.rejectedWithoutTime += 1;
    if (order.acceptMinutes != null) bucket.accept.push(order.acceptMinutes);
    if (order.pickupMinutes != null) bucket.pickup.push(order.pickupMinutes);
  }

  totals.acceptCount = acceptMinutes.length;
  totals.acceptMedianMinutes = median(acceptMinutes);
  totals.acceptAvgMinutes = average(acceptMinutes);
  totals.pickupCount = pickupMinutes.length;
  totals.pickupMedianMinutes = median(pickupMinutes);
  totals.pickupAvgMinutes = average(pickupMinutes);

  const statuses: PickingStatusRow[] = [...statusCounts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status, "es"));

  const stores: PickingStoreRow[] = [...storeBuckets.values()]
    .map((bucket) => {
      const rejectedUnits = bucket.row.rejected + bucket.row.partial;
      return {
        ...bucket.row,
        rejectRate: bucket.row.orders ? rejectedUnits / bucket.row.orders : 0,
        acceptCount: bucket.accept.length,
        acceptMedianMinutes: median(bucket.accept),
        acceptAvgMinutes: average(bucket.accept),
        pickupCount: bucket.pickup.length,
        pickupMedianMinutes: median(bucket.pickup),
        pickupAvgMinutes: average(bucket.pickup),
      };
    })
    .sort((a, b) => b.rejected + b.partial - (a.rejected + a.partial) || b.orders - a.orders || a.store.localeCompare(b.store, "es"));

  return { totals, statuses, stores };
}

async function loadInstance(
  instance: InstanceId,
  from: string,
  toExclusive: string,
  scopes: BannerScope[],
) {
  const pool = await getPool(instance);
  const missingOrders = await missingColumns(pool, "dbo.Ges_EcoOrders", REQUIRED_ORDER_COLUMNS);
  const missingLines = await missingColumns(pool, "dbo.Ges_EcoOrder_Product", REQUIRED_LINE_COLUMNS);
  const missing = [...missingOrders, ...missingLines];
  if (missing.length) {
    throw new Error(`faltan columnas (${missing.join(", ")})`);
  }
  const [orders, rejections] = await Promise.all([
    loadOrders(pool, from, toExclusive, scopes),
    loadRejections(pool, from, toExclusive, scopes),
  ]);
  return { orders, rejections };
}

export async function loadStorePicking(from: string, to: string, banners: PickingBannerCode[]): Promise<PickingReport> {
  const selected = new Set(banners);
  const scopes = BANNER_SCOPES.filter((item) => selected.has(item.code));
  const byInstance = new Map<InstanceId, BannerScope[]>();
  for (const scope of scopes) {
    const instance: InstanceId = scope.code === "ANDPAC" ? "andpac" : "default";
    const list = byInstance.get(instance) ?? [];
    list.push(scope);
    byInstance.set(instance, list);
  }

  const toExclusive = nextDate(to);
  const warnings: string[] = [];
  const orders: OrderFact[] = [];
  const rejections: PickingRejectionRow[] = [];

  for (const [instance, instanceScopes] of byInstance) {
    const names = instanceScopes.map((item) => pickingBannerLabel(item.code)).join(", ");
    try {
      const loaded = await loadInstance(instance, from, toExclusive, instanceScopes);
      orders.push(...loaded.orders);
      rejections.push(...loaded.rejections);
    } catch (error) {
      const message = error instanceof Error ? error.message : "no fue posible consultar Gestión";
      warnings.push(`${names} no está disponible: ${message}`);
    }
  }

  if (rejections.length >= REJECTION_LIMIT) {
    warnings.push(`Se muestran los ${REJECTION_LIMIT} rechazos más recientes del rango.`);
  }

  const summary = summarize(orders);
  return {
    generatedAt: new Date().toISOString(),
    from,
    to,
    banners,
    warnings,
    totals: summary.totals,
    statuses: summary.statuses,
    stores: summary.stores,
    rejections,
  };
}
