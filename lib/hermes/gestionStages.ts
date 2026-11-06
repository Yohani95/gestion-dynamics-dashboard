import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { normalizeOrder } from "./normalization";
import type { HermesBannerConfig, NormalizedOrder } from "./types";

const ORDER_MATCH = `
  CONVERT(NVARCHAR(100), O.Id_Pedido_Origen) = @OrderId
  OR CONVERT(NVARCHAR(100), O.Id_Pedido_Externo) = @OrderId
  OR CONVERT(NVARCHAR(100), O.buy_order) = @OrderId
  OR CONVERT(NVARCHAR(100), O.Id_Pedido_VTEX) = @OrderId
`;

const ECO_SELECT = `
  O.Cod_Pedido,
  O.Id_Pedido_Origen,
  O.Id_Pedido_Externo,
  O.Id_Pedido_VTEX,
  O.buy_order,
  O.grand_total,
  O.status,
  O.shipping_status,
  O.Estado,
  O.Estadopedido,
  O.created_at,
  O.FechaHoraCarga,
  O.Cod_TiendaPreparacion,
  O.Cod_TiendaDestino,
  O.FechaEntregaEIT,
  O.FechaEntregaTienda,
  O.FechaEntrega,
  O.Id_Delivery,
  O.shop_id,
  O.Id_Boleta,
  O.GenBoleta,
  T.Codigo_Numerico AS TiendaCodigoNumerico,
  T.Descripcion AS TiendaDescripcion
`;

function chunkIds(ids: string[], size = 80) {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  return chunks;
}

function toIso(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

function resolveDestination(row: Record<string, unknown>): {
  DestinationType: "eit" | "store" | "unknown";
  DestinationCode: string | null;
} {
  const deliveryId =
    row.Id_Delivery != null && String(row.Id_Delivery).trim()
      ? String(row.Id_Delivery).trim()
      : null;
  const tiendaCodigo =
    row.TiendaCodigoNumerico != null ? String(row.TiendaCodigoNumerico) : null;
  const tiendaDestino =
    row.Cod_TiendaDestino != null ? String(row.Cod_TiendaDestino) : null;

  if (row.FechaEntregaEIT || deliveryId) {
    return { DestinationType: "eit", DestinationCode: deliveryId ?? tiendaCodigo };
  }
  if (row.FechaEntregaTienda || tiendaDestino) {
    return {
      DestinationType: "store",
      DestinationCode: tiendaCodigo ?? tiendaDestino,
    };
  }
  if (row.Cod_TiendaPreparacion) {
    return { DestinationType: "store", DestinationCode: tiendaCodigo };
  }
  return { DestinationType: "unknown", DestinationCode: null };
}

function mapLines(rows: Array<Record<string, unknown>>) {
  return rows
    .map((row) => ({
      sku: String(row.sku ?? "").trim(),
      ean: row.ean != null && String(row.ean).trim() ? String(row.ean).trim() : null,
      quantity: Number(row.quantity) || 0,
    }))
    .filter((line) => line.sku);
}

async function loadEcoLines(pool: sql.ConnectionPool, codPedido: string) {
  const result = await pool
    .request()
    .input("CodPedido", sql.UniqueIdentifier, codPedido)
    .query(
      prefixSqlBatch(`
        SELECT EstiloColorTalla AS sku, CodigoBarra AS ean, Cantidad AS quantity
        FROM dbo.Ges_EcoOrder_Product WITH (NOLOCK)
        WHERE Cod_Pedido = @CodPedido
        ORDER BY NroLinea, EstiloColorTalla;
      `),
    );
  return mapLines(result.recordset as Array<Record<string, unknown>>);
}

async function loadEcoHeader(pool: sql.ConnectionPool, orderId: string) {
  const result = await pool
    .request()
    .input("OrderId", sql.NVarChar(100), orderId)
    .query(
      prefixSqlBatch(`
        SELECT TOP (1) ${ECO_SELECT}
        FROM dbo.Ges_EcoOrders O WITH (NOLOCK)
        LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK)
          ON T.Cod_Tienda = O.Cod_TiendaPreparacion
        WHERE ${ORDER_MATCH}
        ORDER BY COALESCE(O.FechaHoraCarga, O.created_at) DESC;
      `),
    );
  return (result.recordset[0] as Record<string, unknown> | undefined) ?? null;
}

function buildNormalized(
  config: HermesBannerConfig,
  orderId: string,
  header: Record<string, unknown>,
  lines: Array<{ sku: string; ean: string | null; quantity: number }>,
  extras: Record<string, unknown> = {},
): NormalizedOrder {
  const destination = resolveDestination(header);
  const resolvedOrderId =
    (header.Id_Pedido_Origen != null && String(header.Id_Pedido_Origen).trim()) ||
    (header.Id_Pedido_VTEX != null && String(header.Id_Pedido_VTEX).trim()) ||
    orderId;
  const payload = {
    OrderId: resolvedOrderId,
    OrderGroup: header.buy_order ?? header.Id_Pedido_Externo ?? null,
    CreatedAt:
      toIso(header.FechaHoraCarga) ??
      toIso(header.created_at) ??
      toIso(extras.CreatedAt) ??
      new Date(0).toISOString(),
    Status: header.status ?? header.Estadopedido ?? header.Estado ?? null,
    TotalGross: header.grand_total ?? null,
    DestinationType: destination.DestinationType,
    DestinationCode: destination.DestinationCode,
    items: lines,
    ...extras,
    eco: header,
  };
  return normalizeOrder(payload, config.bannerCode, config.fulfillmentPolicy, orderId);
}

function indexHeaderKeys(header: Record<string, unknown>, target: Map<string, Record<string, unknown>>) {
  for (const key of [
    header.Id_Pedido_Origen,
    header.Id_Pedido_VTEX,
    header.Id_Pedido_Externo,
    header.buy_order,
  ]) {
    const text = key != null ? String(key).trim() : "";
    if (text && !target.has(text)) target.set(text, header);
  }
}

/**
 * Carga SAT/Dynamics/fulfillment en lote (pocas queries) para toda la cohorte VTEX.
 */
export async function loadGestionStagesBatch(
  config: HermesBannerConfig,
  orderIds: string[],
): Promise<{
  sat: Map<string, NormalizedOrder>;
  dynamics: Map<string, NormalizedOrder>;
  fulfillment: Map<string, NormalizedOrder>;
}> {
  const sat = new Map<string, NormalizedOrder>();
  const dynamics = new Map<string, NormalizedOrder>();
  const fulfillment = new Map<string, NormalizedOrder>();
  if (!orderIds.length) return { sat, dynamics, fulfillment };

  const pool = await getPool(config.instance);
  const headersByKey = new Map<string, Record<string, unknown>>();
  const headersByCod = new Map<string, Record<string, unknown>>();

  for (const ids of chunkIds(orderIds, 80)) {
    const request = pool.request();
    const placeholders = ids.map((id, index) => {
      const name = `oid${index}`;
      request.input(name, sql.NVarChar(100), id);
      return `@${name}`;
    });
    const inList = placeholders.join(", ");
    const result = await request.query(
      prefixSqlBatch(`
        SELECT ${ECO_SELECT}
        FROM dbo.Ges_EcoOrders O WITH (NOLOCK)
        LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK)
          ON T.Cod_Tienda = O.Cod_TiendaPreparacion
        WHERE CONVERT(NVARCHAR(100), O.Id_Pedido_Origen) IN (${inList})
           OR CONVERT(NVARCHAR(100), O.Id_Pedido_Externo) IN (${inList})
           OR CONVERT(NVARCHAR(100), O.buy_order) IN (${inList})
           OR CONVERT(NVARCHAR(100), O.Id_Pedido_VTEX) IN (${inList});
      `),
    );
    for (const row of result.recordset as Array<Record<string, unknown>>) {
      const cod = row.Cod_Pedido != null ? String(row.Cod_Pedido) : "";
      if (!cod) continue;
      if (!headersByCod.has(cod)) headersByCod.set(cod, row);
      indexHeaderKeys(row, headersByKey);
    }
  }

  const codPedidos = [...headersByCod.keys()];
  const linesByCod = new Map<string, Array<{ sku: string; ean: string | null; quantity: number }>>();
  for (const ids of chunkIds(codPedidos, 80)) {
    const request = pool.request();
    const placeholders = ids.map((id, index) => {
      const name = `cod${index}`;
      request.input(name, sql.UniqueIdentifier, id);
      return `@${name}`;
    });
    const result = await request.query(
      prefixSqlBatch(`
        SELECT Cod_Pedido, EstiloColorTalla AS sku, CodigoBarra AS ean, Cantidad AS quantity
        FROM dbo.Ges_EcoOrder_Product WITH (NOLOCK)
        WHERE Cod_Pedido IN (${placeholders.join(", ")})
        ORDER BY Cod_Pedido, NroLinea, EstiloColorTalla;
      `),
    );
    for (const row of result.recordset as Array<Record<string, unknown>>) {
      const cod = String(row.Cod_Pedido);
      const bucket = linesByCod.get(cod) ?? [];
      const line = mapLines([row])[0];
      if (line) bucket.push(line);
      linesByCod.set(cod, bucket);
    }
  }

  const boletaIds = [...headersByCod.values()]
    .map((row) => (row.Id_Boleta != null ? String(row.Id_Boleta) : ""))
    .filter(Boolean);
  const dynamicsByBoleta = new Map<string, Record<string, unknown>>();
  for (const ids of chunkIds(boletaIds, 80)) {
    const request = pool.request();
    const placeholders = ids.map((id, index) => {
      const name = `bol${index}`;
      request.input(name, sql.UniqueIdentifier, id);
      return `@${name}`;
    });
    const result = await request.query(
      prefixSqlBatch(`
        SELECT Id_Estado, Fecha, Id_Documento, Id_Documento_Dynamics, Estado, Mensaje
        FROM (
          SELECT
            Id_Estado, Fecha, Id_Documento, Id_Documento_Dynamics, Estado, Mensaje,
            ROW_NUMBER() OVER (PARTITION BY Id_Documento ORDER BY Fecha DESC, Id_Estado DESC) AS rn
          FROM dbo.Ges_EstadoEnvioDynamics WITH (NOLOCK)
          WHERE Id_Documento IN (${placeholders.join(", ")})
        ) X
        WHERE rn = 1;
      `),
    );
    for (const row of result.recordset as Array<Record<string, unknown>>) {
      dynamicsByBoleta.set(String(row.Id_Documento), row);
    }
  }

  for (const orderId of orderIds) {
    const header = headersByKey.get(orderId);
    if (!header?.Cod_Pedido) continue;
    const cod = String(header.Cod_Pedido);
    const lines = linesByCod.get(cod) ?? [];
    sat.set(orderId, buildNormalized(config, orderId, header, lines, { stage: "sat" }));

    const destination = resolveDestination(header);
    if (destination.DestinationType !== "unknown") {
      fulfillment.set(
        orderId,
        buildNormalized(config, orderId, header, lines, {
          stage: "fulfillment",
          CreatedAt:
            toIso(header.FechaEntregaEIT) ??
            toIso(header.FechaEntregaTienda) ??
            toIso(header.FechaEntrega) ??
            toIso(header.FechaHoraCarga),
        }),
      );
    }

    if (header.Id_Boleta) {
      const dyn = dynamicsByBoleta.get(String(header.Id_Boleta));
      if (dyn) {
        dynamics.set(
          orderId,
          buildNormalized(config, orderId, header, lines, {
            stage: "dynamics",
            CreatedAt: toIso(dyn.Fecha),
            Status: dyn.Estado != null ? String(dyn.Estado) : dyn.Mensaje,
            Id_Documento_Dynamics: dyn.Id_Documento_Dynamics,
            dynamics: dyn,
          }),
        );
      }
    }
  }

  return { sat, dynamics, fulfillment };
}

/** Lectura SAT desde tablas existentes de Gestion (sin crear vistas). */
export async function getSatOrderFromGestion(
  config: HermesBannerConfig,
  orderId: string,
): Promise<NormalizedOrder | null> {
  const pool = await getPool(config.instance);
  const header = await loadEcoHeader(pool, orderId);
  if (!header?.Cod_Pedido) return null;
  const lines = await loadEcoLines(pool, String(header.Cod_Pedido));
  return buildNormalized(config, orderId, header, lines, { stage: "sat" });
}

/** Dynamics vía Id_Boleta de Ges_EcoOrders → Ges_EstadoEnvioDynamics. */
export async function getDynamicsOrderFromGestion(
  config: HermesBannerConfig,
  orderId: string,
): Promise<NormalizedOrder | null> {
  const pool = await getPool(config.instance);
  const header = await loadEcoHeader(pool, orderId);
  if (!header?.Cod_Pedido) return null;
  if (!header.Id_Boleta) return null;

  const dyn = await pool
    .request()
    .input("IdDoc", sql.UniqueIdentifier, header.Id_Boleta)
    .query(
      prefixSqlBatch(`
        SELECT TOP (1)
          Id_Estado,
          Fecha,
          Id_Documento,
          Id_Documento_Dynamics,
          Estado,
          Mensaje
        FROM dbo.Ges_EstadoEnvioDynamics WITH (NOLOCK)
        WHERE Id_Documento = @IdDoc
        ORDER BY Fecha DESC, Id_Estado DESC;
      `),
    );
  const row = dyn.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;

  const lines = await loadEcoLines(pool, String(header.Cod_Pedido));
  return buildNormalized(config, orderId, header, lines, {
    stage: "dynamics",
    CreatedAt: toIso(row.Fecha),
    Status: row.Estado != null ? String(row.Estado) : row.Mensaje,
    Id_Documento_Dynamics: row.Id_Documento_Dynamics,
    dynamics: row,
  });
}

/** Destino EIT/tienda desde campos ya presentes en Ges_EcoOrders. */
export async function getFulfillmentOrderFromGestion(
  config: HermesBannerConfig,
  orderId: string,
): Promise<NormalizedOrder | null> {
  const pool = await getPool(config.instance);
  const header = await loadEcoHeader(pool, orderId);
  if (!header?.Cod_Pedido) return null;

  const destination = resolveDestination(header);
  if (destination.DestinationType === "unknown") return null;

  const lines = await loadEcoLines(pool, String(header.Cod_Pedido));
  return buildNormalized(config, orderId, header, lines, {
    stage: "fulfillment",
    CreatedAt:
      toIso(header.FechaEntregaEIT) ??
      toIso(header.FechaEntregaTienda) ??
      toIso(header.FechaEntrega) ??
      toIso(header.FechaHoraCarga),
  });
}

export function isBuiltinSqlSource(value: string | undefined | null) {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return (
    normalized === "builtin" ||
    normalized === "gestion" ||
    normalized === "ges_ecoorders" ||
    normalized === "dbo.ges_ecoorders"
  );
}
