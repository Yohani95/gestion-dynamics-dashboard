import "server-only";
import sql from "mssql";
import { normalizeOrder } from "./normalization";
import type { HermesBannerConfig } from "./types";

let poolPromise: Promise<sql.ConnectionPool> | null = null;

async function resolveConnectionString() {
  const direct = process.env.HERMES_SQL_CONNECTION_STRING?.trim();
  if (direct) return direct;
  const server = process.env.HERMES_SQL_SERVER?.trim();
  const database = process.env.HERMES_SQL_DATABASE?.trim();
  const user = process.env.HERMES_SQL_USER?.trim();
  const password = process.env.HERMES_SQL_PASSWORD;
  if (!server || !database) throw new Error("Faltan HERMES_SQL_SERVER y HERMES_SQL_DATABASE.");
  if (!user || password === undefined) throw new Error("Faltan HERMES_SQL_USER y HERMES_SQL_PASSWORD.");
  const port = Number(process.env.HERMES_SQL_PORT || "1433");
  const encrypt = process.env.HERMES_SQL_ENCRYPT === "true";
  return { server, database, user, password, port: Number.isFinite(port) ? port : 1433, options: { encrypt, trustServerCertificate: true }, pool: { max: 10, min: 0 }, connectionTimeout: 30_000, requestTimeout: 120_000 } satisfies sql.config;
}

export async function getHermesPool() {
  poolPromise ??= resolveConnectionString().then((connection) => new sql.ConnectionPool(connection).connect());
  try { return await poolPromise; } catch (error) { poolPromise = null; throw error; }
}

function parseJson(value: unknown) {
  if (typeof value !== "string") return value ?? null;
  try { return JSON.parse(value) as unknown; } catch { return value; }
}

function jsonContainsExact(value: unknown, expected: string): boolean {
  if (typeof value === "string") return value.toUpperCase() === expected.toUpperCase();
  if (Array.isArray(value)) return value.some((item) => jsonContainsExact(item, expected));
  if (value && typeof value === "object") return Object.values(value).some((item) => jsonContainsExact(item, expected));
  return false;
}

/**
 * En HermesDb la columna IdSite de moddo_orders suele quedar fija en 1130 (hub).
 * El sitio real del banner está en el JSON: $.idSite / $.idSiteOriginal.
 */
function sqlMatchesModdoSite(alias = "") {
  const col = alias ? `${alias}.` : "";
  return `(
    @IdSite IS NULL
    OR JSON_VALUE(${col}RawPayloadJson, '$.idSite') = @IdSite
    OR JSON_VALUE(${col}RawPayloadJson, '$.idSiteOriginal') = @IdSite
  )`;
}

export async function getHermesOrderDirect(config: HermesBannerConfig, orderId: string) {
  const pool = await getHermesPool();
  const result = await pool.request().input("OrderId", sql.NVarChar(100), orderId).input("IdSite", sql.NVarChar(32), config.idSite || null).query(`
    SELECT TOP (1) IdSite, OrderNumber, GeneralOrderNumber, InternalOrderId, OrderDateUtc,
      Status, ExternalStatusId, Channel, Amount, RawPayloadJson, FirstSeenAtUtc, LastSeenAtUtc, LastPolledAtUtc
    FROM dbo.moddo_orders WITH (NOLOCK)
    WHERE ${sqlMatchesModdoSite()}
      AND (OrderNumber = @OrderId OR GeneralOrderNumber = @OrderId OR RawPayloadJson LIKE '%' + @OrderId + '%')
    ORDER BY LastSeenAtUtc DESC;
  `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return normalizeOrder({ ...row, rawJson: parseJson(row.RawPayloadJson) }, config.bannerCode, config.fulfillmentPolicy, orderId);
}

/** Carga pedidos HERMES de un site en ventana de fechas y los indexa por ids VTEX/Moddo. */
export async function loadHermesOrdersBatch(
  config: HermesBannerConfig,
  orderIds: string[],
  from: string,
  to: string,
) {
  const map = new Map<string, ReturnType<typeof normalizeOrder>>();
  if (!orderIds.length) return map;
  const pool = await getHermesPool();
  const fromDate = new Date(`${from}T00:00:00.000Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - 1);
  const toDate = new Date(`${to}T23:59:59.999Z`);
  toDate.setUTCDate(toDate.getUTCDate() + 1);

  const result = await pool
    .request()
    .input("IdSite", sql.NVarChar(32), config.idSite || null)
    .input("FromUtc", sql.DateTime2, fromDate)
    .input("ToUtc", sql.DateTime2, toDate)
    .query(`
      SELECT IdSite, OrderNumber, GeneralOrderNumber, InternalOrderId, OrderDateUtc,
        Status, ExternalStatusId, Channel, Amount, RawPayloadJson, FirstSeenAtUtc, LastSeenAtUtc, LastPolledAtUtc
      FROM dbo.moddo_orders WITH (NOLOCK)
      WHERE ${sqlMatchesModdoSite()}
        AND (
          (OrderDateUtc >= @FromUtc AND OrderDateUtc <= @ToUtc)
          OR (LastSeenAtUtc >= @FromUtc AND LastSeenAtUtc <= @ToUtc)
          OR (FirstSeenAtUtc >= @FromUtc AND FirstSeenAtUtc <= @ToUtc)
        );
    `);

  const wanted = new Set(orderIds);
  for (const row of result.recordset as Array<Record<string, unknown>>) {
    const raw = parseJson(row.RawPayloadJson);
    const normalized = normalizeOrder(
      { ...row, rawJson: raw },
      config.bannerCode,
      config.fulfillmentPolicy,
    );
    const keys = new Set<string>();
    if (normalized.orderId) keys.add(normalized.orderId);
    if (row.OrderNumber != null) keys.add(String(row.OrderNumber));
    if (row.GeneralOrderNumber != null) keys.add(String(row.GeneralOrderNumber));
    const payloadText =
      typeof row.RawPayloadJson === "string"
        ? row.RawPayloadJson
        : JSON.stringify(raw ?? "");
    for (const match of payloadText.match(/\d{10,}-\d{2}/g) ?? []) keys.add(match);

    for (const key of keys) {
      if (!wanted.has(key)) continue;
      if (!map.has(key)) map.set(key, normalized);
    }
  }
  return map;
}

function mapCatalogItem(row: Record<string, unknown>) {
  return {
    bannerCode: String(row.BannerCode ?? row.bannerCode ?? ""),
    parentCode: String(row.ParentCode ?? row.parentCode ?? ""),
    name: String(row.Name ?? row.name ?? ""),
    brand: String(row.Brand ?? row.brand ?? ""),
    updatedAtUtc: row.UpdatedAtUtc ?? row.updatedAtUtc ?? null,
    variantCount: Number(row.VariantCount ?? row.variantCount ?? 0),
    imageCount: Number(row.ImageCount ?? row.imageCount ?? 0),
  };
}

export async function searchHermesCatalog(queryText: string, bannerCode: string, page: number, pageSize: number) {
  const pool = await getHermesPool();
  page = Math.max(1, page);
  pageSize = Math.min(200, Math.max(1, pageSize));
  const offset = (page - 1) * pageSize;
  const query = queryText.trim();
  const request = pool
    .request()
    .input("BannerCode", sql.NVarChar(32), bannerCode || null)
    .input("Query", sql.NVarChar(256), query.length >= 2 ? query : null)
    .input("Offset", sql.Int, offset)
    .input("PageSize", sql.Int, pageSize);

  // Sin texto: solo últimos productos del banner (evita full-scan de 20k+ filas).
  if (query.length < 2) {
    const recent = await request.query(`
      SELECT BannerCode, ParentCode, Name, Brand, UpdatedAtUtc,
        (SELECT COUNT(*) FROM dbo.canonical_variants v WITH (NOLOCK) WHERE v.ProductId = p.Id) VariantCount,
        (SELECT COUNT(*) FROM dbo.canonical_attributes a WITH (NOLOCK) WHERE a.ProductId = p.Id AND a.Name LIKE 'IMAGE_URL%' AND a.Value <> '') ImageCount,
        COUNT(*) OVER() Total
      FROM (
        SELECT TOP (200) Id, BannerCode, ParentCode, Name, Brand, UpdatedAtUtc
        FROM dbo.canonical_products WITH (NOLOCK)
        WHERE (@BannerCode IS NULL OR BannerCode = @BannerCode)
        ORDER BY UpdatedAtUtc DESC
      ) p
      ORDER BY UpdatedAtUtc DESC
      OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
    `);
    const items = recent.recordset.map((row) => mapCatalogItem(row as Record<string, unknown>));
    return { page, pageSize, total: Number(recent.recordset[0]?.Total ?? 0), items, mode: "recent" as const };
  }

  const result = await request.query(`
    WITH Filtered AS (
      SELECT TOP (500) p.Id, p.BannerCode, p.ParentCode, p.Name, p.Brand, p.UpdatedAtUtc
      FROM dbo.canonical_products p WITH (NOLOCK)
      WHERE (@BannerCode IS NULL OR p.BannerCode = @BannerCode)
        AND (
          p.ParentCode LIKE @Query + '%'
          OR p.ParentCode LIKE '%' + @Query + '%'
          OR p.Name LIKE '%' + @Query + '%'
          OR p.Brand LIKE '%' + @Query + '%'
          OR EXISTS (
            SELECT 1 FROM dbo.canonical_variants v WITH (NOLOCK)
            WHERE v.ProductId = p.Id
              AND (v.Sku LIKE '%' + @Query + '%' OR v.Ean LIKE '%' + @Query + '%')
          )
        )
      ORDER BY
        CASE WHEN p.ParentCode LIKE @Query + '%' THEN 0 ELSE 1 END,
        p.UpdatedAtUtc DESC
    )
    SELECT f.BannerCode, f.ParentCode, f.Name, f.Brand, f.UpdatedAtUtc,
      (SELECT COUNT(*) FROM dbo.canonical_variants v WITH (NOLOCK) WHERE v.ProductId = f.Id) VariantCount,
      (SELECT COUNT(*) FROM dbo.canonical_attributes a WITH (NOLOCK) WHERE a.ProductId = f.Id AND a.Name LIKE 'IMAGE_URL%' AND a.Value <> '') ImageCount,
      COUNT(*) OVER() Total
    FROM Filtered f
    ORDER BY f.UpdatedAtUtc DESC
    OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
  `);
  const items = result.recordset.map((row) => mapCatalogItem(row as Record<string, unknown>));
  return { page, pageSize, total: Number(result.recordset[0]?.Total ?? 0), items, mode: "search" as const };
}

type StockSupplyHit = { ean: string; stock: number; idTienda: string };

function extractStockHits(requestJson: unknown, eanSet: Set<string>): StockSupplyHit[] {
  if (!requestJson || typeof requestJson !== "object") return [];
  const suministros = (requestJson as { suministros?: unknown }).suministros;
  if (!Array.isArray(suministros)) return [];
  const hits: StockSupplyHit[] = [];
  for (const row of suministros) {
    if (!row || typeof row !== "object") continue;
    const ean = String((row as { ean?: unknown }).ean ?? "").trim();
    if (!ean || !eanSet.has(ean)) continue;
    hits.push({
      ean,
      stock: Number((row as { stock?: unknown }).stock ?? 0),
      idTienda: String((row as { idTienda?: unknown }).idTienda ?? ""),
    });
  }
  return hits;
}

/** Stock→MODDO: solo lotes INCREMENTAL (payloads chicos). Evita escanear TOTAL de decenas de MB. */
export async function getHermesStockDispatches(bannerCode: string, eans: string[], days = 7) {
  const uniqueEans = [...new Set(eans.map((ean) => ean.trim()).filter(Boolean))].slice(0, 12);
  if (!uniqueEans.length) return [];
  const eanSet = new Set(uniqueEans);
  const pool = await getHermesPool();
  const lookbackDays = Math.min(30, Math.max(1, days));
  const request = pool
    .request()
    .input("BannerCode", sql.NVarChar(32), bannerCode)
    .input("Days", sql.Int, lookbackDays);
  const likes = uniqueEans
    .map((ean, index) => {
      request.input(`Ean${index}`, sql.NVarChar(64), ean);
      return `CHARINDEX(@Ean${index}, p.RequestContent) > 0`;
    })
    .join(" OR ");

  const result = await request.query(`
    SELECT TOP (15)
      r.Id RunId, q.Id QueueItemId, q.IntegrationType, q.Status QueueStatus,
      q.ResponseStatusCode, q.EntityKeysJson,
      CASE WHEN DATALENGTH(p.RequestContent) > 400000 THEN NULL ELSE p.RequestContent END AS RequestContent,
      LEFT(CAST(p.ResponseContent AS nvarchar(max)), 500) AS ResponseContent,
      p.StatusCode,
      r.StartedAtUtc, q.ProcessedAtUtc, q.EnqueuedAtUtc,
      DATALENGTH(p.RequestContent) AS RequestBytes
    FROM dbo.integration_queue_items q WITH (NOLOCK)
    INNER JOIN dbo.integration_runs r WITH (NOLOCK) ON r.Id = q.RunId
    INNER JOIN dbo.integration_payloads p WITH (NOLOCK) ON p.QueueItemId = q.Id
    WHERE q.IntegrationType = N'Stock'
      AND q.BannerCode = @BannerCode
      AND q.EnqueuedAtUtc >= DATEADD(day, -@Days, SYSUTCDATETIME())
      AND q.EntityKeysJson LIKE N'%INCREMENTAL%'
      AND (${likes})
    ORDER BY q.EnqueuedAtUtc DESC;
  `);

  return result.recordset
    .map((row) => {
      const requestJson = parseJson(row.RequestContent);
      const matchedSupplies = extractStockHits(requestJson, eanSet);
      const statusCode = Number(row.StatusCode ?? row.ResponseStatusCode ?? 0);
      const successful = matchedSupplies.length > 0 && statusCode >= 200 && statusCode < 300;
      return {
        runId: row.RunId,
        queueItemId: row.QueueItemId,
        integrationType: row.IntegrationType,
        queueStatus: row.QueueStatus,
        responseStatusCode: row.ResponseStatusCode != null ? Number(row.ResponseStatusCode) : null,
        statusCode: Number.isFinite(statusCode) ? statusCode : null,
        successful,
        matchedSupplies,
        entityKeys: parseJson(row.EntityKeysJson),
        responsePreview: typeof row.ResponseContent === "string" ? row.ResponseContent : null,
        enqueuedAtUtc: row.EnqueuedAtUtc,
        processedAtUtc: row.ProcessedAtUtc,
      };
    })
    .filter((row) => row.matchedSupplies.length > 0);
}

export async function getHermesProductTrace(parentCode: string, bannerCode: string) {
  const pool = await getHermesPool();
  const productResult = await pool.request().input("ParentCode", sql.NVarChar(128), parentCode).input("BannerCode", sql.NVarChar(32), bannerCode).query(`
    SELECT TOP (1) Id, BannerCode, ParentCode, Name, Brand FROM dbo.canonical_products WITH (NOLOCK)
    WHERE ParentCode = @ParentCode AND BannerCode = @BannerCode;
  `);
  const product = productResult.recordset[0] as Record<string, unknown> | undefined;
  if (!product) return null;
  const detail = await pool.request().input("ProductId", sql.UniqueIdentifier, product.Id).input("ParentCode", sql.NVarChar(128), parentCode).input("BannerCode", sql.NVarChar(32), bannerCode).query(`
    SELECT 'variant' Kind, Sku Value1, Ean Value2, Color Value3, Size Value4, NULL Value5 FROM dbo.canonical_variants WITH (NOLOCK) WHERE ProductId = @ProductId
    UNION ALL
    SELECT 'image', Value, NULL, NULL, NULL, NULL FROM dbo.canonical_attributes WITH (NOLOCK) WHERE ProductId = @ProductId AND Name LIKE 'IMAGE_URL%' AND Value <> '';
    -- Solo metadatos de Product (sin RequestContent completo: evita colgar la UI).
    SELECT TOP (20) r.Id RunId, q.Id QueueItemId, q.IntegrationType, q.Status QueueStatus,
      q.ResponseStatusCode, q.EntityKeysJson,
      LEFT(CAST(p.RequestContent AS nvarchar(max)), 1500) AS RequestPreview,
      LEFT(CAST(p.ResponseContent AS nvarchar(max)), 500) AS ResponsePreview,
      p.StatusCode,
      r.StartedAtUtc, q.ProcessedAtUtc, q.EnqueuedAtUtc
    FROM dbo.integration_queue_items q WITH (NOLOCK)
    INNER JOIN dbo.integration_runs r WITH (NOLOCK) ON r.Id = q.RunId
    OUTER APPLY (
      SELECT TOP (1) ip.RequestContent, ip.ResponseContent, ip.StatusCode
      FROM dbo.integration_payloads ip WITH (NOLOCK)
      WHERE ip.QueueItemId = q.Id
      ORDER BY ip.CreatedAtUtc DESC
    ) p
    WHERE q.BannerCode = @BannerCode
      AND q.IntegrationType = N'Product'
      AND q.EntityKeysJson LIKE '%' + @ParentCode + '%'
    ORDER BY q.EnqueuedAtUtc DESC;
  `);
  const detailSets = detail.recordsets as sql.IRecordSet<Record<string, unknown>>[];
  const rows = detailSets[0] as Array<Record<string, unknown>>;
  const dispatchRows = detailSets[1] as Array<Record<string, unknown>>;
  const variants = rows
    .filter((row) => row.Kind === "variant")
    .map((row) => ({ sku: row.Value1, ean: row.Value2, color: row.Value3, size: row.Value4 }));
  const dispatches = dispatchRows.map((row) => {
    const entityKeys = parseJson(row.EntityKeysJson);
    const requestPreview = typeof row.RequestPreview === "string" ? row.RequestPreview : null;
    const responsePreview = typeof row.ResponsePreview === "string" ? row.ResponsePreview : null;
    const found =
      jsonContainsExact(entityKeys, parentCode) ||
      (requestPreview ? requestPreview.toUpperCase().includes(parentCode.toUpperCase()) : false);
    const statusCode = Number(row.StatusCode ?? row.ResponseStatusCode ?? 0);
    const successful = found && statusCode >= 200 && statusCode < 300;
    return {
      runId: row.RunId,
      queueItemId: row.QueueItemId,
      integrationType: row.IntegrationType,
      queueStatus: row.QueueStatus,
      responseStatusCode: row.ResponseStatusCode != null ? Number(row.ResponseStatusCode) : null,
      productFoundInPayload: found,
      successful,
      entityKeys,
      requestJson: requestPreview ? parseJson(requestPreview) ?? requestPreview : null,
      responseJson: responsePreview ? parseJson(responsePreview) ?? responsePreview : null,
      startedAtUtc: row.StartedAtUtc,
      processedAtUtc: row.ProcessedAtUtc,
      enqueuedAtUtc: row.EnqueuedAtUtc,
    };
  });
  return {
    bannerCode: product.BannerCode,
    parentCode: product.ParentCode,
    name: product.Name,
    brand: product.Brand,
    canonicalExists: true,
    variants,
    images: rows.filter((row) => row.Kind === "image").map((row) => row.Value1),
    dispatches,
    sentSuccessfully: dispatches.some((row) => row.successful),
    stockDispatches: [] as Awaited<ReturnType<typeof getHermesStockDispatches>>,
    stockSentSuccessfully: null as boolean | null,
    stockSendsPending: true,
  };
}

export type HermesOrderRecord = {
  id: string;
  idSite: string | null;
  orderNumber: string;
  generalOrderNumber: string | null;
  internalOrderId: number | null;
  orderDateUtc: string | null;
  status: number;
  externalStatusId: number | null;
  channel: string | null;
  amount: number | null;
  firstSeenAtUtc: string | null;
  lastSeenAtUtc: string | null;
  lastPolledAtUtc: string | null;
  rawJson: unknown;
};

function mapHermesOrderRecord(row: Record<string, unknown>): HermesOrderRecord {
  const rawJson = parseJson(row.RawPayloadJson);
  const jsonObj = rawJson && typeof rawJson === "object" ? (rawJson as Record<string, unknown>) : null;
  const jsonSite = jsonObj?.idSite ?? jsonObj?.idSiteOriginal;
  return {
    id: String(row.Id),
    idSite:
      jsonSite != null && String(jsonSite).trim()
        ? String(jsonSite)
        : row.IdSite != null
          ? String(row.IdSite)
          : null,
    orderNumber: String(row.OrderNumber ?? ""),
    generalOrderNumber: row.GeneralOrderNumber != null ? String(row.GeneralOrderNumber) : null,
    internalOrderId: row.InternalOrderId != null ? Number(row.InternalOrderId) : null,
    orderDateUtc: row.OrderDateUtc != null ? String(row.OrderDateUtc) : null,
    status: Number(row.Status ?? 0),
    externalStatusId: row.ExternalStatusId != null ? Number(row.ExternalStatusId) : null,
    channel: row.Channel != null ? String(row.Channel) : null,
    amount: row.Amount != null ? Number(row.Amount) : null,
    firstSeenAtUtc: row.FirstSeenAtUtc != null ? String(row.FirstSeenAtUtc) : null,
    lastSeenAtUtc: row.LastSeenAtUtc != null ? String(row.LastSeenAtUtc) : null,
    lastPolledAtUtc: row.LastPolledAtUtc != null ? String(row.LastPolledAtUtc) : null,
    rawJson,
  };
}

export async function findHermesOrderRecord(orderId: string, idSite?: string | null): Promise<HermesOrderRecord | null> {
  const pool = await getHermesPool();
  const result = await pool
    .request()
    .input("OrderId", sql.NVarChar(100), orderId.trim())
    .input("IdSite", sql.NVarChar(32), idSite || null)
    .query(`
      SELECT TOP (1)
        Id, IdSite, OrderNumber, GeneralOrderNumber, InternalOrderId, OrderDateUtc,
        Status, ExternalStatusId, Channel, Amount, RawPayloadJson,
        FirstSeenAtUtc, LastSeenAtUtc, LastPolledAtUtc
      FROM dbo.moddo_orders WITH (NOLOCK)
      WHERE ${sqlMatchesModdoSite()}
        AND (
          OrderNumber = @OrderId
          OR GeneralOrderNumber = @OrderId
          OR CAST(InternalOrderId AS nvarchar(32)) = @OrderId
          OR RawPayloadJson LIKE '%' + @OrderId + '%'
        )
      ORDER BY LastSeenAtUtc DESC;
    `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapHermesOrderRecord(row);
}

/** Exact identifiers for interactive tracing; avoid scanning every JSON payload with LIKE. */
export async function findHermesTraceRecord(orderId: string, idSite: string): Promise<HermesOrderRecord | null> {
  const { traceDeadline } = await import("./traceModel");
  const pool = await traceDeadline(getHermesPool());
  const request = pool.request().input("OrderId", sql.NVarChar(100), orderId.trim()).input("IdSite", sql.NVarChar(32), idSite);
  const timer = setTimeout(() => request.cancel(), 15_000);
  try {
    const result = await request.query(`SELECT TOP(1) Id,IdSite,OrderNumber,GeneralOrderNumber,InternalOrderId,OrderDateUtc,Status,ExternalStatusId,Channel,Amount,RawPayloadJson,FirstSeenAtUtc,LastSeenAtUtc,LastPolledAtUtc
      FROM dbo.moddo_orders WHERE ${sqlMatchesModdoSite()} AND (OrderNumber=@OrderId OR GeneralOrderNumber=@OrderId OR InternalOrderId=TRY_CONVERT(bigint,@OrderId)
      OR JSON_VALUE(RawPayloadJson,'$.originalOrderNumber')=@OrderId) ORDER BY LastSeenAtUtc DESC;`);
    return result.recordset[0] ? mapHermesOrderRecord(result.recordset[0]) : null;
  } finally { clearTimeout(timer); }
}

export async function findHermesOrderById(id: string): Promise<HermesOrderRecord | null> {
  const pool = await getHermesPool();
  const result = await pool.request().input("Id", sql.UniqueIdentifier, id).query(`
    SELECT TOP (1)
      Id, IdSite, OrderNumber, GeneralOrderNumber, InternalOrderId, OrderDateUtc,
      Status, ExternalStatusId, Channel, Amount, RawPayloadJson,
      FirstSeenAtUtc, LastSeenAtUtc, LastPolledAtUtc
    FROM dbo.moddo_orders WITH (NOLOCK)
    WHERE Id = @Id;
  `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapHermesOrderRecord(row);
}

export async function updateHermesOrderStatus(options: {
  id: string;
  status: number;
  externalStatusId?: number | null;
}) {
  const pool = await getHermesPool();
  const request = pool
    .request()
    .input("Id", sql.UniqueIdentifier, options.id)
    .input("Status", sql.Int, options.status);
  const setExternal =
    options.externalStatusId === undefined
      ? ""
      : ", ExternalStatusId = @ExternalStatusId";
  if (options.externalStatusId !== undefined) {
    request.input(
      "ExternalStatusId",
      sql.Int,
      options.externalStatusId === null ? null : options.externalStatusId,
    );
  }
  const result = await request.query(`
    UPDATE dbo.moddo_orders
    SET Status = @Status${setExternal},
        LastSeenAtUtc = SYSUTCDATETIME()
    OUTPUT
      inserted.Id, inserted.IdSite, inserted.OrderNumber, inserted.GeneralOrderNumber,
      inserted.InternalOrderId, inserted.OrderDateUtc, inserted.Status, inserted.ExternalStatusId,
      inserted.Channel, inserted.Amount, inserted.FirstSeenAtUtc, inserted.LastSeenAtUtc, inserted.LastPolledAtUtc
    WHERE Id = @Id;
  `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.Id),
    idSite: row.IdSite != null ? String(row.IdSite) : null,
    orderNumber: String(row.OrderNumber ?? ""),
    generalOrderNumber: row.GeneralOrderNumber != null ? String(row.GeneralOrderNumber) : null,
    internalOrderId: row.InternalOrderId != null ? Number(row.InternalOrderId) : null,
    orderDateUtc: row.OrderDateUtc != null ? String(row.OrderDateUtc) : null,
    status: Number(row.Status ?? 0),
    externalStatusId: row.ExternalStatusId != null ? Number(row.ExternalStatusId) : null,
    channel: row.Channel != null ? String(row.Channel) : null,
    amount: row.Amount != null ? Number(row.Amount) : null,
    firstSeenAtUtc: row.FirstSeenAtUtc != null ? String(row.FirstSeenAtUtc) : null,
    lastSeenAtUtc: row.LastSeenAtUtc != null ? String(row.LastSeenAtUtc) : null,
    lastPolledAtUtc: row.LastPolledAtUtc != null ? String(row.LastPolledAtUtc) : null,
  };
}

export type HermesVariantDiagnosisRecord = {
  bannerCode: string;
  parentCode: string;
  sku: string;
  ean: string | null;
  color: string | null;
  size: string | null;
  sizeSystem: string | null;
  categoryOriginal: string;
  categoryHomologated: string;
  categoryMapped: boolean;
  eanOccurrences: number;
};

export async function findHermesVariantsForDiagnosis(
  bannerCode: string,
  skus: string[],
  eans: string[],
): Promise<HermesVariantDiagnosisRecord[]> {
  const normalizedSkus = [...new Set(skus.map((value) => value.trim()).filter(Boolean))].slice(0, 50);
  const normalizedEans = [...new Set(eans.map((value) => value.trim()).filter(Boolean))].slice(0, 50);
  if (!normalizedSkus.length && !normalizedEans.length) return [];

  const pool = await getHermesPool();
  const request = pool.request().input("BannerCode", sql.NVarChar(32), bannerCode);
  const skuParams = normalizedSkus.map((value, index) => {
    const name = `Sku${index}`;
    request.input(name, sql.NVarChar(128), value);
    return `@${name}`;
  });
  const eanParams = normalizedEans.map((value, index) => {
    const name = `Ean${index}`;
    request.input(name, sql.NVarChar(64), value);
    return `@${name}`;
  });
  const filters: string[] = [];
  if (skuParams.length) filters.push(`UPPER(v.Sku) IN (${skuParams.join(", ")})`);
  if (eanParams.length) filters.push(`v.Ean IN (${eanParams.join(", ")})`);

  const result = await request.query(`
    SELECT
      p.BannerCode,
      p.ParentCode,
      v.Sku,
      v.Ean,
      v.Color,
      v.Size,
      v.SizeSystem,
      p.CategoryOriginal,
      p.CategoryHomologated,
      CASE WHEN EXISTS (
        SELECT 1
        FROM dbo.mapping_rules mr WITH (NOLOCK)
        INNER JOIN dbo.banner_configs bc WITH (NOLOCK) ON bc.Id = mr.BannerConfigId
        WHERE bc.BannerCode = p.BannerCode
          AND mr.RuleType = N'category'
          AND mr.IsActive = 1
          AND mr.SourceValue = p.CategoryOriginal
      ) THEN 1 ELSE 0 END AS CategoryMapped,
      (
        SELECT COUNT(*)
        FROM dbo.canonical_variants duplicate WITH (NOLOCK)
        INNER JOIN dbo.canonical_products duplicateProduct WITH (NOLOCK)
          ON duplicateProduct.Id = duplicate.ProductId
        WHERE duplicateProduct.BannerCode = p.BannerCode
          AND duplicate.Ean = v.Ean
          AND NULLIF(LTRIM(RTRIM(v.Ean)), N'') IS NOT NULL
      ) AS EanOccurrences
    FROM dbo.canonical_variants v WITH (NOLOCK)
    INNER JOIN dbo.canonical_products p WITH (NOLOCK) ON p.Id = v.ProductId
    WHERE p.BannerCode = @BannerCode
      AND (${filters.join(" OR ")});
  `);

  return (result.recordset as Array<Record<string, unknown>>).map((row) => ({
    bannerCode: String(row.BannerCode ?? ""),
    parentCode: String(row.ParentCode ?? ""),
    sku: String(row.Sku ?? ""),
    ean: row.Ean != null && String(row.Ean).trim() ? String(row.Ean) : null,
    color: row.Color != null ? String(row.Color) : null,
    size: row.Size != null && String(row.Size).trim() ? String(row.Size) : null,
    sizeSystem: row.SizeSystem != null && String(row.SizeSystem).trim() ? String(row.SizeSystem) : null,
    categoryOriginal: String(row.CategoryOriginal ?? ""),
    categoryHomologated: String(row.CategoryHomologated ?? ""),
    categoryMapped: Boolean(row.CategoryMapped),
    eanOccurrences: Number(row.EanOccurrences ?? 0),
  }));
}

export type HermesDispatchDiagnosisRecord = {
  parentCode: string;
  queueItemId: string;
  status: string;
  responseStatusCode: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  errorDetails: string | null;
  responsePreview: string | null;
  enqueuedAtUtc: string | null;
};

export async function findHermesProductDispatchesForDiagnosis(
  bannerCode: string,
  parentCodes: string[],
): Promise<HermesDispatchDiagnosisRecord[]> {
  const parents = [...new Set(parentCodes.map((value) => value.trim()).filter(Boolean))].slice(0, 30);
  if (!parents.length) return [];

  const pool = await getHermesPool();
  const request = pool.request().input("BannerCode", sql.NVarChar(32), bannerCode);
  const clauses = parents.map((value, index) => {
    const name = `Parent${index}`;
    request.input(name, sql.NVarChar(128), value);
    return `CHARINDEX(@${name}, q.EntityKeysJson) > 0`;
  });
  const result = await request.query(`
    SELECT TOP (100)
      q.Id QueueItemId,
      q.EntityKeysJson,
      q.Status,
      q.ResponseStatusCode,
      q.EnqueuedAtUtc,
      latestError.Code ErrorCode,
      latestError.Message ErrorMessage,
      latestError.Details ErrorDetails,
      LEFT(CAST(latestPayload.ResponseContent AS nvarchar(max)), 1000) ResponsePreview
    FROM dbo.integration_queue_items q WITH (NOLOCK)
    OUTER APPLY (
      SELECT TOP (1) e.Code, e.Message, e.Details
      FROM dbo.integration_errors e WITH (NOLOCK)
      WHERE e.QueueItemId = q.Id
      ORDER BY e.CreatedAtUtc DESC
    ) latestError
    OUTER APPLY (
      SELECT TOP (1) p.ResponseContent
      FROM dbo.integration_payloads p WITH (NOLOCK)
      WHERE p.QueueItemId = q.Id
      ORDER BY p.CreatedAtUtc DESC
    ) latestPayload
    WHERE q.BannerCode = @BannerCode
      AND q.IntegrationType = N'Product'
      AND (${clauses.join(" OR ")})
    ORDER BY q.EnqueuedAtUtc DESC;
  `);

  const records: HermesDispatchDiagnosisRecord[] = [];
  for (const row of result.recordset as Array<Record<string, unknown>>) {
    const entityKeys = parseJson(row.EntityKeysJson);
    const serialized = JSON.stringify(entityKeys ?? "");
    const parentCode = parents.find((parent) =>
      serialized.toUpperCase().includes(parent.toUpperCase()),
    );
    if (!parentCode) continue;
    records.push({
      parentCode,
      queueItemId: String(row.QueueItemId ?? ""),
      status: String(row.Status ?? ""),
      responseStatusCode: row.ResponseStatusCode != null ? Number(row.ResponseStatusCode) : null,
      errorCode: row.ErrorCode != null ? String(row.ErrorCode) : null,
      errorMessage: row.ErrorMessage != null ? String(row.ErrorMessage) : null,
      errorDetails: row.ErrorDetails != null ? String(row.ErrorDetails) : null,
      responsePreview: row.ResponsePreview != null ? String(row.ResponsePreview) : null,
      enqueuedAtUtc: row.EnqueuedAtUtc != null ? String(row.EnqueuedAtUtc) : null,
    });
  }
  return records;
}

export async function getHermesRuns(bannerCode: string, page: number, pageSize: number) {
  const pool = await getHermesPool();
  page = Math.max(1, page);
  pageSize = Math.min(200, Math.max(1, pageSize));
  const result = await pool
    .request()
    .input("BannerCode", sql.NVarChar(32), bannerCode || null)
    .input("Offset", sql.Int, (page - 1) * pageSize)
    .input("PageSize", sql.Int, pageSize)
    .query(`
    SELECT Id RunId, SourceRunId, BannerCode, RequestedIntegrationTypes, Status, RawRecordCount, CanonicalProductCount,
      ValidationErrors, QueueItemsCreated, QueueItemsFailed, DurationMinutes, StubbedExternalCalls, StartedAtUtc, CompletedAtUtc, COUNT(*) OVER() Total
    FROM dbo.integration_runs WITH (NOLOCK) WHERE (@BannerCode IS NULL OR BannerCode = @BannerCode)
    ORDER BY StartedAtUtc DESC OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
  `);
  const items = result.recordset.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      runId: String(r.RunId ?? ""),
      sourceRunId: r.SourceRunId ?? null,
      bannerCode: String(r.BannerCode ?? ""),
      requestedIntegrationTypes: String(r.RequestedIntegrationTypes ?? ""),
      status: String(r.Status ?? ""),
      rawRecordCount: Number(r.RawRecordCount ?? 0),
      canonicalProductCount: Number(r.CanonicalProductCount ?? 0),
      validationErrors: Number(r.ValidationErrors ?? 0),
      queueItemsCreated: Number(r.QueueItemsCreated ?? 0),
      queueItemsFailed: Number(r.QueueItemsFailed ?? 0),
      durationMinutes: Number(r.DurationMinutes ?? 0),
      stubbedExternalCalls: Boolean(r.StubbedExternalCalls),
      startedAtUtc: r.StartedAtUtc ?? null,
      completedAtUtc: r.CompletedAtUtc ?? null,
    };
  });
  return { page, pageSize, total: Number(result.recordset[0]?.Total ?? 0), items };
}

export async function getHermesRun(runId: string) {
  const pool = await getHermesPool();
  const request = pool.request().input("RunId", sql.UniqueIdentifier, runId);
  const result = await request.query(`
    SELECT TOP (1) Id RunId, SourceRunId, BannerCode, RequestedIntegrationTypes, Status, RawRecordCount, CanonicalProductCount,
      ValidationErrors, QueueItemsCreated, QueueItemsFailed, DurationMinutes, StubbedExternalCalls, StartedAtUtc, CompletedAtUtc FROM dbo.integration_runs WITH (NOLOCK) WHERE Id = @RunId;
    SELECT Id QueueItemId, BannerCode, IntegrationType, Status, AttemptCount, EntityKeysJson, ResponseEndpoint, ResponseStatusCode,
      DurationMinutes, EnqueuedAtUtc, ProcessedAtUtc,
      (SELECT COUNT(*) FROM dbo.integration_payloads p WITH (NOLOCK) WHERE p.QueueItemId = q.Id) PayloadCount,
      (SELECT COUNT(*) FROM dbo.integration_errors e WITH (NOLOCK) WHERE e.QueueItemId = q.Id) ErrorCount
    FROM dbo.integration_queue_items q WITH (NOLOCK) WHERE RunId = @RunId ORDER BY EnqueuedAtUtc;
    SELECT Id ErrorId, QueueItemId, Category, Code, Message, Details, CreatedAtUtc FROM dbo.integration_errors WITH (NOLOCK) WHERE RunId = @RunId ORDER BY CreatedAtUtc DESC;
  `);
  const sets = result.recordsets as sql.IRecordSet<Record<string, unknown>>[];
  const rawRun = sets[0]?.[0];
  if (!rawRun) return null;
  const run = {
    runId: String(rawRun.RunId ?? ""),
    sourceRunId: rawRun.SourceRunId ?? null,
    bannerCode: String(rawRun.BannerCode ?? ""),
    requestedIntegrationTypes: String(rawRun.RequestedIntegrationTypes ?? ""),
    status: String(rawRun.Status ?? ""),
    queueItemsCreated: Number(rawRun.QueueItemsCreated ?? 0),
    queueItemsFailed: Number(rawRun.QueueItemsFailed ?? 0),
    durationMinutes: Number(rawRun.DurationMinutes ?? 0),
    startedAtUtc: rawRun.StartedAtUtc ?? null,
    completedAtUtc: rawRun.CompletedAtUtc ?? null,
  };
  const queueItems = sets[1].map((row) => ({
    queueItemId: String(row.QueueItemId ?? ""),
    bannerCode: String(row.BannerCode ?? ""),
    integrationType: String(row.IntegrationType ?? ""),
    status: String(row.Status ?? ""),
    attemptCount: Number(row.AttemptCount ?? 0),
    responseEndpoint: row.ResponseEndpoint ?? null,
    responseStatusCode: row.ResponseStatusCode != null ? Number(row.ResponseStatusCode) : null,
    payloadCount: Number(row.PayloadCount ?? 0),
    errorCount: Number(row.ErrorCount ?? 0),
    entityKeys: parseJson(row.EntityKeysJson),
    enqueuedAtUtc: row.EnqueuedAtUtc ?? null,
    processedAtUtc: row.ProcessedAtUtc ?? null,
  }));
  return { run, queueItems, errors: sets[2] };
}

export async function getHermesPayloads(queueItemId: string) {
  const pool = await getHermesPool(); const result = await pool.request().input("QueueItemId", sql.UniqueIdentifier, queueItemId).query(`
    SELECT Id PayloadId, QueueItemId, Endpoint, RequestContent, ResponseContent, StatusCode, DurationMinutes, CreatedAtUtc
    FROM dbo.integration_payloads WITH (NOLOCK) WHERE QueueItemId = @QueueItemId ORDER BY CreatedAtUtc DESC;
  `);
  return result.recordset.map((row: Record<string, unknown>) => ({ ...row, requestJson: parseJson(row.RequestContent), responseJson: parseJson(row.ResponseContent), RequestContent: undefined, ResponseContent: undefined }));
}
