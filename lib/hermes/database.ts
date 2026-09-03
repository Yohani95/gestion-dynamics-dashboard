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

async function getHermesPool() {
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

export async function getHermesOrderDirect(config: HermesBannerConfig, orderId: string) {
  const pool = await getHermesPool();
  const result = await pool.request().input("OrderId", sql.NVarChar(100), orderId).input("IdSite", sql.NVarChar(32), config.idSite || null).query(`
    SELECT TOP (1) IdSite, OrderNumber, GeneralOrderNumber, InternalOrderId, OrderDateUtc,
      Status, ExternalStatusId, Channel, Amount, RawPayloadJson, FirstSeenAtUtc, LastSeenAtUtc, LastPolledAtUtc
    FROM dbo.moddo_orders WITH (NOLOCK)
    WHERE (@IdSite IS NULL OR IdSite = @IdSite)
      AND (OrderNumber = @OrderId OR GeneralOrderNumber = @OrderId OR RawPayloadJson LIKE '%' + @OrderId + '%')
    ORDER BY LastSeenAtUtc DESC;
  `);
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return normalizeOrder({ ...row, rawJson: parseJson(row.RawPayloadJson) }, config.bannerCode, config.fulfillmentPolicy, orderId);
}

export async function searchHermesCatalog(queryText: string, bannerCode: string, page: number, pageSize: number) {
  const pool = await getHermesPool();
  page = Math.max(1, page); pageSize = Math.min(200, Math.max(1, pageSize));
  const offset = (page - 1) * pageSize;
  const request = pool.request().input("BannerCode", sql.NVarChar(32), bannerCode || null).input("Query", sql.NVarChar(256), queryText || null).input("Offset", sql.Int, offset).input("PageSize", sql.Int, pageSize);
  const result = await request.query(`
    WITH Filtered AS (
      SELECT p.Id, p.BannerCode, p.ParentCode, p.Name, p.Brand, p.UpdatedAtUtc
      FROM dbo.canonical_products p WITH (NOLOCK)
      WHERE (@BannerCode IS NULL OR p.BannerCode = @BannerCode)
        AND (@Query IS NULL OR p.ParentCode LIKE '%' + @Query + '%' OR p.Name LIKE '%' + @Query + '%'
          OR p.Brand LIKE '%' + @Query + '%' OR EXISTS (
            SELECT 1 FROM dbo.canonical_variants v WITH (NOLOCK)
            WHERE v.ProductId = p.Id AND (v.Sku LIKE '%' + @Query + '%' OR v.Ean LIKE '%' + @Query + '%')))
    )
    SELECT f.BannerCode, f.ParentCode, f.Name, f.Brand, f.UpdatedAtUtc,
      (SELECT COUNT(*) FROM dbo.canonical_variants v WITH (NOLOCK) WHERE v.ProductId = f.Id) VariantCount,
      (SELECT COUNT(*) FROM dbo.canonical_attributes a WITH (NOLOCK) WHERE a.ProductId = f.Id AND a.Name LIKE 'IMAGE_URL%' AND a.Value <> '') ImageCount,
      COUNT(*) OVER() Total
    FROM Filtered f ORDER BY f.ParentCode OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
  `);
  const items = result.recordset.map(({ Total: _total, ...row }) => row);
  return { page, pageSize, total: Number(result.recordset[0]?.Total ?? 0), items };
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
    SELECT TOP (50) r.Id RunId, q.Id QueueItemId, q.IntegrationType, q.Status QueueStatus,
      q.ResponseStatusCode, q.EntityKeysJson, p.RequestContent, p.ResponseContent, p.StatusCode,
      r.StartedAtUtc, q.ProcessedAtUtc
    FROM dbo.integration_queue_items q WITH (NOLOCK)
    INNER JOIN dbo.integration_runs r WITH (NOLOCK) ON r.Id = q.RunId
    OUTER APPLY (SELECT TOP (1) ip.RequestContent, ip.ResponseContent, ip.StatusCode FROM dbo.integration_payloads ip WITH (NOLOCK) WHERE ip.QueueItemId = q.Id ORDER BY ip.CreatedAtUtc DESC) p
    WHERE q.BannerCode = @BannerCode AND q.EntityKeysJson LIKE '%' + @ParentCode + '%'
    ORDER BY q.EnqueuedAtUtc DESC;
  `);
  const detailSets = detail.recordsets as sql.IRecordSet<Record<string, unknown>>[];
  const rows = detailSets[0] as Array<Record<string, unknown>>;
  const dispatchRows = detailSets[1] as Array<Record<string, unknown>>;
  const dispatches = dispatchRows.map((row) => {
    const requestJson = parseJson(row.RequestContent); const responseJson = parseJson(row.ResponseContent);
    const found = jsonContainsExact(requestJson, parentCode); const successful = found && Number(row.StatusCode) >= 200 && Number(row.StatusCode) < 300;
    return { runId: row.RunId, queueItemId: row.QueueItemId, integrationType: row.IntegrationType, queueStatus: row.QueueStatus, responseStatusCode: row.ResponseStatusCode, productFoundInPayload: found, successful, entityKeys: parseJson(row.EntityKeysJson), requestJson, responseJson, startedAtUtc: row.StartedAtUtc, processedAtUtc: row.ProcessedAtUtc };
  });
  return { bannerCode: product.BannerCode, parentCode: product.ParentCode, name: product.Name, brand: product.Brand, canonicalExists: true,
    variants: rows.filter((row) => row.Kind === "variant").map((row) => ({ sku: row.Value1, ean: row.Value2, color: row.Value3, size: row.Value4 })),
    images: rows.filter((row) => row.Kind === "image").map((row) => row.Value1), dispatches, sentSuccessfully: dispatches.some((row) => row.successful) };
}

export async function getHermesRuns(bannerCode: string, page: number, pageSize: number) {
  const pool = await getHermesPool(); page = Math.max(1, page); pageSize = Math.min(200, Math.max(1, pageSize));
  const result = await pool.request().input("BannerCode", sql.NVarChar(32), bannerCode || null).input("Offset", sql.Int, (page - 1) * pageSize).input("PageSize", sql.Int, pageSize).query(`
    SELECT Id RunId, SourceRunId, BannerCode, RequestedIntegrationTypes, Status, RawRecordCount, CanonicalProductCount,
      ValidationErrors, QueueItemsCreated, QueueItemsFailed, DurationMinutes, StubbedExternalCalls, StartedAtUtc, CompletedAtUtc, COUNT(*) OVER() Total
    FROM dbo.integration_runs WITH (NOLOCK) WHERE (@BannerCode IS NULL OR BannerCode = @BannerCode)
    ORDER BY StartedAtUtc DESC OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
  `);
  const items = result.recordset.map(({ Total: _total, ...row }) => row);
  return { page, pageSize, total: Number(result.recordset[0]?.Total ?? 0), items };
}

export async function getHermesRun(runId: string) {
  const pool = await getHermesPool(); const request = pool.request().input("RunId", sql.UniqueIdentifier, runId);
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
  const run = sets[0]?.[0]; if (!run) return null;
  return { run, queueItems: sets[1].map((row: Record<string, unknown>) => ({ ...row, entityKeys: parseJson(row.EntityKeysJson) })), errors: sets[2] };
}

export async function getHermesPayloads(queueItemId: string) {
  const pool = await getHermesPool(); const result = await pool.request().input("QueueItemId", sql.UniqueIdentifier, queueItemId).query(`
    SELECT Id PayloadId, QueueItemId, Endpoint, RequestContent, ResponseContent, StatusCode, DurationMinutes, CreatedAtUtc
    FROM dbo.integration_payloads WITH (NOLOCK) WHERE QueueItemId = @QueueItemId ORDER BY CreatedAtUtc DESC;
  `);
  return result.recordset.map((row: Record<string, unknown>) => ({ ...row, requestJson: parseJson(row.RequestContent), responseJson: parseJson(row.ResponseContent), RequestContent: undefined, ResponseContent: undefined }));
}
