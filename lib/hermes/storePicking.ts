import "server-only";
import sql from "mssql";
import { pickingMinutes, summarizePicking, type PickingOrderFact } from "./pickingModel";
import { getPool, prefixSqlBatch } from "@/lib/db";
import type { InstanceId } from "@/lib/instances";
import {
  pickingBannerLabel,
  type PickingBannerCode,
  type PickingRejectionRow,
  type PickingReport,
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
  "Cod_TiendaPreparacion",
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

function asCount(value: unknown) {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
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
    ), LineStores AS (
      SELECT P.Cod_Pedido, P.Cod_TiendaPreparacion,
        MAX(CASE WHEN ISNULL(P.Cantidad_Rechazo, 0) > 0 OR P.EstadoProducto = 'R' THEN 1 ELSE 0 END) AS HasLineReject
      FROM dbo.Ges_EcoOrder_Product P
      INNER JOIN Ventana V ON V.Cod_Pedido=P.Cod_Pedido
      GROUP BY P.Cod_Pedido, P.Cod_TiendaPreparacion
    )
    SELECT
      CONVERT(nvarchar(36),V.Cod_Pedido) AS OrderKey,
      V.Banner,
      COALESCE(NULLIF(T.Descripcion, ''), N'Sin tienda de preparación') AS StoreName,
      V.StatusName,
      V.DecisionCode,
      V.AcceptMinutes,
      V.RejectMinutes,
      V.PickupMinutes,
      ISNULL(S.HasLineReject,0) AS HasLineReject
    FROM Ventana V
    LEFT JOIN LineStores S ON S.Cod_Pedido=V.Cod_Pedido
    LEFT JOIN dbo.Ges_Tiendas T ON T.Cod_Tienda=S.Cod_TiendaPreparacion;
  `));
  return (result.recordset as Array<Record<string, unknown>>).flatMap((row) => {
    const banner = asBanner(row.Banner);
    if (!banner) return [];
    const fact: PickingOrderFact = {
      orderId: asText(row.OrderKey),
      banner,
      bannerLabel: pickingBannerLabel(banner),
      store: asText(row.StoreName, "Sin tienda"),
      status: asText(row.StatusName, "Sin estado"),
      decision: asText(row.DecisionCode).toUpperCase(),
      acceptMinutes: pickingMinutes(row.AcceptMinutes),
      rejectMinutes: pickingMinutes(row.RejectMinutes),
      pickupMinutes: pickingMinutes(row.PickupMinutes),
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
    LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK) ON T.Cod_Tienda = P.Cod_TiendaPreparacion
    LEFT JOIN dbo.Ges_Tiendas H WITH (NOLOCK) ON H.Cod_Tienda = O.Cod_TiendaPreparacion
    LEFT JOIN dbo.Ges_Empresas E WITH (NOLOCK) ON E.Cod_Empresa = H.Cod_Empresa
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
      rejectMinutes: kind === "total" ? pickingMinutes(row.RejectMinutes) : null,
    };
    return [item];
  });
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
  const orders: PickingOrderFact[] = [];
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

  const summary = summarizePicking(orders);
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
