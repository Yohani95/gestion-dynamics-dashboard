import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { isMeliAppConfigured, MELI_APPS, type MeliAppKey } from "./config";
import { decryptSecret, encryptSecret, hashOAuthState } from "./crypto";
import type {
  MeliConnectionStatus,
  MeliReturnItem,
  MeliReturnListResult,
  MeliReturnRecord,
  NormalizedMeliReturn,
} from "./types";

type AccountRow = {
  Id: number;
  AppKey: MeliAppKey;
  DisplayName: string;
  SellerId: string;
  SiteId: string | null;
  AccessTokenEncrypted: Buffer;
  AccessTokenIv: Buffer;
  AccessTokenTag: Buffer;
  RefreshTokenEncrypted: Buffer;
  RefreshTokenIv: Buffer;
  RefreshTokenTag: Buffer;
  TokenExpiresAt: Date;
  LastRefreshAt: Date | null;
};

function schemaError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/Invalid object name.*Ges_Meli/i.test(message)) {
    throw new Error("Tablas Mercado Libre no encontradas. Ejecuta scripts/sql/Ges_MeliReturns.sql.");
  }
  throw error instanceof Error ? error : new Error(message);
}

function iso(value: Date | string | null | undefined) {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export async function createOAuthState(state: string, username: string, codeVerifier: string, appKey: MeliAppKey) {
  const encryptedVerifier = encryptSecret(codeVerifier);
  try {
    const pool = await getPool();
    await pool.request()
      .input("hash", sql.Char(64), hashOAuthState(state))
      .input("username", sql.NVarChar(120), username)
      .input("appKey", sql.NVarChar(40), appKey)
      .input("verifier", sql.VarBinary(sql.MAX), encryptedVerifier.encrypted)
      .input("verifierIv", sql.VarBinary(32), encryptedVerifier.iv)
      .input("verifierTag", sql.VarBinary(32), encryptedVerifier.tag)
      .input("keyVersion", sql.Int, encryptedVerifier.keyVersion)
      .query(prefixSqlBatch(`
        DELETE FROM dbo.Ges_MeliOAuthState WHERE ExpiresAt < SYSUTCDATETIME() OR ConsumedAt IS NOT NULL;
        INSERT INTO dbo.Ges_MeliOAuthState
          (StateHash, Usuario, AppKey, CodeVerifierEncrypted, CodeVerifierIv, CodeVerifierTag, KeyVersion, ExpiresAt)
        VALUES
          (@hash, @username, @appKey, @verifier, @verifierIv, @verifierTag, @keyVersion, DATEADD(MINUTE, 10, SYSUTCDATETIME()));
      `));
  } catch (error) {
    schemaError(error);
  }
}

export async function consumeOAuthState(state: string) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await new sql.Request(transaction)
      .input("hash", sql.Char(64), hashOAuthState(state))
      .query<{
        Id: number;
        Usuario: string;
        AppKey: MeliAppKey;
        CodeVerifierEncrypted: Buffer;
        CodeVerifierIv: Buffer;
        CodeVerifierTag: Buffer;
      }>(prefixSqlBatch(`
        SELECT Id, Usuario, AppKey, CodeVerifierEncrypted, CodeVerifierIv, CodeVerifierTag
        FROM dbo.Ges_MeliOAuthState WITH (UPDLOCK, HOLDLOCK)
        WHERE StateHash = @hash AND ConsumedAt IS NULL AND ExpiresAt >= SYSUTCDATETIME();
      `));
    const row = result.recordset[0];
    if (!row) throw new Error("Estado OAuth invalido o expirado.");
    await new sql.Request(transaction)
      .input("id", sql.BigInt, row.Id)
      .query(prefixSqlBatch(`UPDATE dbo.Ges_MeliOAuthState SET ConsumedAt = SYSUTCDATETIME() WHERE Id = @id;`));
    await transaction.commit();
    return {
      username: row.Usuario,
      appKey: row.AppKey,
      codeVerifier: decryptSecret(row.CodeVerifierEncrypted, row.CodeVerifierIv, row.CodeVerifierTag),
    };
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    schemaError(error);
  }
}

export async function saveAccountTokens(input: {
  appKey: MeliAppKey;
  displayName: string;
  sellerId: string;
  siteId: string | null;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}) {
  const access = encryptSecret(input.accessToken);
  const refresh = encryptSecret(input.refreshToken);
  try {
    const pool = await getPool();
    await pool.request()
      .input("sellerId", sql.NVarChar(40), input.sellerId)
      .input("appKey", sql.NVarChar(40), input.appKey)
      .input("displayName", sql.NVarChar(120), input.displayName)
      .input("siteId", sql.NVarChar(10), input.siteId)
      .input("access", sql.VarBinary(sql.MAX), access.encrypted)
      .input("accessIv", sql.VarBinary(32), access.iv)
      .input("accessTag", sql.VarBinary(32), access.tag)
      .input("refresh", sql.VarBinary(sql.MAX), refresh.encrypted)
      .input("refreshIv", sql.VarBinary(32), refresh.iv)
      .input("refreshTag", sql.VarBinary(32), refresh.tag)
      .input("expiresAt", sql.DateTime2, new Date(Date.now() + Math.max(60, input.expiresIn) * 1000))
      .input("keyVersion", sql.Int, access.keyVersion)
      .query(prefixSqlBatch(`
        MERGE dbo.Ges_MeliAccount AS target
        USING (SELECT @appKey AS AppKey) AS source
          ON target.AppKey = source.AppKey OR (
            target.AppKey IS NULL AND target.SellerId = @sellerId
            AND NOT EXISTS (SELECT 1 FROM dbo.Ges_MeliAccount existing WHERE existing.AppKey = @appKey)
          )
        WHEN MATCHED THEN UPDATE SET
          AppKey = @appKey, SellerId = @sellerId, DisplayName = @displayName, SiteId = @siteId, Activo = 1,
          AccessTokenEncrypted = @access, AccessTokenIv = @accessIv, AccessTokenTag = @accessTag,
          RefreshTokenEncrypted = @refresh, RefreshTokenIv = @refreshIv, RefreshTokenTag = @refreshTag,
          TokenExpiresAt = @expiresAt, KeyVersion = @keyVersion,
          LastRefreshAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT
          (AppKey, DisplayName, SellerId, SiteId, Activo, AccessTokenEncrypted, AccessTokenIv, AccessTokenTag,
           RefreshTokenEncrypted, RefreshTokenIv, RefreshTokenTag, TokenExpiresAt, KeyVersion, LastRefreshAt)
        VALUES
          (@appKey, @displayName, @sellerId, @siteId, 1, @access, @accessIv, @accessTag,
           @refresh, @refreshIv, @refreshTag, @expiresAt, @keyVersion, SYSUTCDATETIME());
      `));
  } catch (error) {
    schemaError(error);
  }
}

export async function getAccountByAppKey(appKey: MeliAppKey, connectedOnly = true) {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input("appKey", sql.NVarChar(40), appKey)
      .query<AccountRow>(prefixSqlBatch(`
      SELECT TOP (1) Id, AppKey, DisplayName, SellerId, SiteId,
        AccessTokenEncrypted, AccessTokenIv, AccessTokenTag,
        RefreshTokenEncrypted, RefreshTokenIv, RefreshTokenTag,
        TokenExpiresAt, LastRefreshAt
      FROM dbo.Ges_MeliAccount WITH (NOLOCK)
      WHERE AppKey = @appKey ${connectedOnly ? "AND Activo = 1" : ""} ORDER BY Id;
    `));
    return result.recordset[0] ?? null;
  } catch (error) {
    schemaError(error);
  }
}

export async function getConnectedAccounts() {
  const pool = await getPool();
  const result = await pool.request().query<AccountRow>(prefixSqlBatch(`
    SELECT Id, AppKey, DisplayName, SellerId, SiteId,
      AccessTokenEncrypted, AccessTokenIv, AccessTokenTag,
      RefreshTokenEncrypted, RefreshTokenIv, RefreshTokenTag,
      TokenExpiresAt, LastRefreshAt
    FROM dbo.Ges_MeliAccount WITH (NOLOCK)
    WHERE Activo = 1 AND AppKey IS NOT NULL
    ORDER BY CASE AppKey WHEN N'tl-puma' THEN 1 WHEN N'latin-brands' THEN 2 ELSE 99 END;
  `));
  return result.recordset;
}

export function decryptAccountTokens(row: AccountRow) {
  return {
    accessToken: decryptSecret(row.AccessTokenEncrypted, row.AccessTokenIv, row.AccessTokenTag),
    refreshToken: decryptSecret(row.RefreshTokenEncrypted, row.RefreshTokenIv, row.RefreshTokenTag),
  };
}

export async function getValidAccessToken(
  appKey: MeliAppKey,
  refresh: (refreshToken: string) => Promise<{ accessToken: string; refreshToken: string; expiresIn: number }>,
  forceRefresh = false,
) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const lock = await new sql.Request(transaction)
      .input("lockResource", sql.NVarChar(255), `Ges_MeliToken_Refresh:${appKey}`)
      .query<{ Result: number }>(prefixSqlBatch(`
      DECLARE @result INT;
      EXEC @result = sys.sp_getapplock @Resource=@lockResource, @LockMode=N'Exclusive', @LockOwner=N'Transaction', @LockTimeout=30000;
      SELECT @result AS Result;
    `));
    if (Number(lock.recordset[0]?.Result ?? -1) < 0) throw new Error("No fue posible bloquear la renovacion OAuth.");
    const accountResult = await new sql.Request(transaction)
      .input("appKey", sql.NVarChar(40), appKey)
      .query<AccountRow>(prefixSqlBatch(`
      SELECT TOP (1) Id, AppKey, DisplayName, SellerId, SiteId,
        AccessTokenEncrypted, AccessTokenIv, AccessTokenTag,
        RefreshTokenEncrypted, RefreshTokenIv, RefreshTokenTag,
        TokenExpiresAt, LastRefreshAt
      FROM dbo.Ges_MeliAccount WITH (UPDLOCK, HOLDLOCK)
      WHERE Activo = 1 AND AppKey = @appKey ORDER BY Id;
    `));
    const row = accountResult.recordset[0];
    if (!row) throw new Error("No hay una cuenta Mercado Libre conectada.");
    const current = decryptAccountTokens(row);
    if (!forceRefresh && row.TokenExpiresAt.getTime() > Date.now() + 5 * 60_000) {
      await transaction.commit();
      return { accessToken: current.accessToken, sellerId: row.SellerId, siteId: row.SiteId };
    }

    const renewed = await refresh(current.refreshToken);
    const access = encryptSecret(renewed.accessToken);
    const nextRefresh = encryptSecret(renewed.refreshToken);
    await new sql.Request(transaction)
      .input("id", sql.BigInt, row.Id)
      .input("access", sql.VarBinary(sql.MAX), access.encrypted)
      .input("accessIv", sql.VarBinary(32), access.iv)
      .input("accessTag", sql.VarBinary(32), access.tag)
      .input("refresh", sql.VarBinary(sql.MAX), nextRefresh.encrypted)
      .input("refreshIv", sql.VarBinary(32), nextRefresh.iv)
      .input("refreshTag", sql.VarBinary(32), nextRefresh.tag)
      .input("expiresAt", sql.DateTime2, new Date(Date.now() + Math.max(60, renewed.expiresIn) * 1000))
      .query(prefixSqlBatch(`
        UPDATE dbo.Ges_MeliAccount SET
          AccessTokenEncrypted=@access, AccessTokenIv=@accessIv, AccessTokenTag=@accessTag,
          RefreshTokenEncrypted=@refresh, RefreshTokenIv=@refreshIv, RefreshTokenTag=@refreshTag,
          TokenExpiresAt=@expiresAt, LastRefreshAt=SYSUTCDATETIME(), UpdatedAt=SYSUTCDATETIME()
        WHERE Id=@id;
      `));
    await transaction.commit();
    return { accessToken: renewed.accessToken, sellerId: row.SellerId, siteId: row.SiteId };
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}

export async function disconnectAccount(appKey: MeliAppKey) {
  try {
    const pool = await getPool();
    await pool.request().input("appKey", sql.NVarChar(40), appKey).query(prefixSqlBatch(`
      UPDATE dbo.Ges_MeliAccount SET Activo = 0, UpdatedAt = SYSUTCDATETIME()
      WHERE AppKey = @appKey;
    `));
  } catch (error) {
    schemaError(error);
  }
}

export async function getConnectionStatuses(): Promise<MeliConnectionStatus[]> {
  try {
    const pool = await getPool();
    const result = await pool.request().query<{
      AppKey: MeliAppKey;
      SellerId: string | null;
      SiteId: string | null;
      TokenExpiresAt: Date | null;
      LastRefreshAt: Date | null;
      LastSyncAt: Date | null;
      LastSyncStatus: string | null;
    }>(prefixSqlBatch(`
      SELECT
        a.AppKey, a.SellerId, a.SiteId, a.TokenExpiresAt, a.LastRefreshAt,
        r.FinishedAt AS LastSyncAt, r.Status AS LastSyncStatus
      FROM dbo.Ges_MeliAccount a WITH (NOLOCK)
      OUTER APPLY (
        SELECT TOP (1) FinishedAt, Status FROM dbo.Ges_MeliSyncRun WITH (NOLOCK)
        WHERE AccountId = a.Id ORDER BY Id DESC
      ) r
      WHERE a.Activo = 1 AND a.AppKey IS NOT NULL;
    `));
    const byKey = new Map(result.recordset.map((row) => [row.AppKey, row]));
    return MELI_APPS.map((app) => {
      const row = byKey.get(app.key);
      return {
        appKey: app.key,
        displayName: app.displayName,
        configured: isMeliAppConfigured(app.key),
        connected: Boolean(row),
        sellerId: row?.SellerId ?? null,
        siteId: row?.SiteId ?? null,
        expiresAt: iso(row?.TokenExpiresAt),
        lastRefreshAt: iso(row?.LastRefreshAt),
        lastSyncAt: iso(row?.LastSyncAt),
        lastSyncStatus: row?.LastSyncStatus ?? null,
      };
    });
  } catch (error) {
    schemaError(error);
  }
}

export async function upsertReturn(value: NormalizedMeliReturn) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const previousResult = await new sql.Request(transaction)
      .input("sellerId", sql.NVarChar(40), value.sellerId)
      .input("returnId", sql.NVarChar(80), value.returnId)
      .query<{ ClaimStatus: string | null; ReturnStatus: string | null; ShipmentStatus: string | null }>(prefixSqlBatch(`
        SELECT ClaimStatus, ReturnStatus, ShipmentStatus
        FROM dbo.Ges_MeliReturn WITH (UPDLOCK, HOLDLOCK)
        WHERE SellerId=@sellerId AND ReturnId=@returnId;
      `));
    const previous = previousResult.recordset[0];
    const request = new sql.Request(transaction);
    request.input("sellerId", sql.NVarChar(40), value.sellerId);
    request.input("returnId", sql.NVarChar(80), value.returnId);
    request.input("claimId", sql.NVarChar(80), value.claimId);
    request.input("orderId", sql.NVarChar(80), value.orderId);
    request.input("shipmentId", sql.NVarChar(80), value.shipmentId);
    request.input("tracking", sql.NVarChar(160), value.tracking);
    request.input("trackingNormalized", sql.NVarChar(160), value.trackingNormalized);
    request.input("claimStatus", sql.NVarChar(80), value.claimStatus);
    request.input("returnStatus", sql.NVarChar(80), value.returnStatus);
    request.input("shipmentStatus", sql.NVarChar(80), value.shipmentStatus);
    request.input("displayStatus", sql.NVarChar(80), value.displayStatus);
    request.input("reason", sql.NVarChar(1000), value.reason);
    request.input("destination", sql.NVarChar(300), value.destination);
    request.input("createdAt", sql.DateTime2, value.createdAt);
    request.input("updatedAt", sql.DateTime2, value.updatedAt);
    request.input("deliveredAt", sql.DateTime2, value.deliveredAt);
    const merged = await request.query<{ Id: number }>(prefixSqlBatch(`
      MERGE dbo.Ges_MeliReturn WITH (HOLDLOCK) AS target
      USING (SELECT @sellerId AS SellerId, @returnId AS ReturnId) AS source
        ON target.SellerId = source.SellerId AND target.ReturnId = source.ReturnId
      WHEN MATCHED THEN UPDATE SET
        ClaimId=@claimId, OrderId=@orderId, ShipmentId=@shipmentId,
        Tracking=@tracking, TrackingNormalized=@trackingNormalized,
        ClaimStatus=@claimStatus, ReturnStatus=@returnStatus, ShipmentStatus=@shipmentStatus,
        DisplayStatus=@displayStatus, Reason=@reason, Destination=@destination,
        ExternalCreatedAt=@createdAt, ExternalUpdatedAt=@updatedAt, DeliveredAt=@deliveredAt,
        SyncedAt=SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT
        (SellerId, ReturnId, ClaimId, OrderId, ShipmentId, Tracking, TrackingNormalized,
         ClaimStatus, ReturnStatus, ShipmentStatus, DisplayStatus, Reason, Destination,
         ExternalCreatedAt, ExternalUpdatedAt, DeliveredAt)
      VALUES
        (@sellerId, @returnId, @claimId, @orderId, @shipmentId, @tracking, @trackingNormalized,
         @claimStatus, @returnStatus, @shipmentStatus, @displayStatus, @reason, @destination,
         @createdAt, @updatedAt, @deliveredAt)
      OUTPUT INSERTED.Id;
    `));
    const returnDbId = merged.recordset[0].Id;

    const transitions = [
      ["CLAIM", previous?.ClaimStatus ?? null, value.claimStatus],
      ["RETURN", previous?.ReturnStatus ?? null, value.returnStatus],
      ["SHIPMENT", previous?.ShipmentStatus ?? null, value.shipmentStatus],
    ] as const;
    for (const [dimension, before, after] of transitions) {
      if (before === after || (!before && !after)) continue;
      await new sql.Request(transaction)
        .input("returnDbId", sql.BigInt, returnDbId)
        .input("dimension", sql.NVarChar(30), dimension)
        .input("before", sql.NVarChar(80), before)
        .input("after", sql.NVarChar(80), after)
        .input("externalAt", sql.DateTime2, value.updatedAt)
        .query(prefixSqlBatch(`
          INSERT dbo.Ges_MeliReturnStatusHistory (ReturnDbId, Dimension, PreviousValue, NewValue, ExternalAt)
          VALUES (@returnDbId, @dimension, @before, @after, @externalAt);
        `));
    }

    await new sql.Request(transaction).input("returnDbId", sql.BigInt, returnDbId)
      .query(prefixSqlBatch(`DELETE FROM dbo.Ges_MeliReturnItem WHERE ReturnDbId = @returnDbId;`));
    for (const item of value.items) {
      await new sql.Request(transaction)
        .input("returnDbId", sql.BigInt, returnDbId)
        .input("itemId", sql.NVarChar(80), item.itemId)
        .input("variationId", sql.NVarChar(80), item.variationId)
        .input("sku", sql.NVarChar(160), item.sku)
        .input("skuSource", sql.NVarChar(30), item.skuSource)
        .input("title", sql.NVarChar(500), item.title)
        .input("variation", sql.NVarChar(1000), item.variation)
        .input("imageUrl", sql.NVarChar(1000), item.imageUrl)
        .input("soldQuantity", sql.Int, item.soldQuantity)
        .input("returnedQuantity", sql.Int, item.returnedQuantity)
        .query(prefixSqlBatch(`
          INSERT dbo.Ges_MeliReturnItem
            (ReturnDbId, ItemId, VariationId, Sku, SkuSource, Title, Variation, ImageUrl, SoldQuantity, ReturnedQuantity)
          VALUES
            (@returnDbId, @itemId, @variationId, @sku, @skuSource, @title, @variation, @imageUrl, @soldQuantity, @returnedQuantity);
        `));
    }
    await transaction.commit();
    return returnDbId;
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}

type ReturnRow = {
  Id: number; SellerId: string; ReturnId: string; ClaimId: string; OrderId: string;
  ShipmentId: string | null; Tracking: string | null; ClaimStatus: string | null;
  ReturnStatus: string | null; ShipmentStatus: string | null; DisplayStatus: string;
  Reason: string | null; Destination: string | null; ExternalCreatedAt: Date | null;
  ExternalUpdatedAt: Date | null; DeliveredAt: Date | null; SyncedAt: Date; TotalRows?: number;
};

type ItemRow = {
  Id: number; ReturnDbId: number; ItemId: string; VariationId: string | null;
  Sku: string | null; SkuSource: "SELLER_SKU" | "SELLER_CUSTOM_FIELD" | "NONE";
  Title: string; Variation: string | null; ImageUrl: string | null;
  SoldQuantity: number; ReturnedQuantity: number | null;
};

function mapItem(row: ItemRow): MeliReturnItem {
  return { id: row.Id, itemId: row.ItemId, variationId: row.VariationId, sku: row.Sku,
    skuSource: row.SkuSource, title: row.Title, variation: row.Variation, imageUrl: row.ImageUrl,
    soldQuantity: row.SoldQuantity, returnedQuantity: row.ReturnedQuantity };
}

function mapReturn(row: ReturnRow, items: MeliReturnItem[]): MeliReturnRecord {
  return { id: row.Id, sellerId: row.SellerId, returnId: row.ReturnId, claimId: row.ClaimId,
    orderId: row.OrderId, shipmentId: row.ShipmentId, tracking: row.Tracking,
    claimStatus: row.ClaimStatus, returnStatus: row.ReturnStatus, shipmentStatus: row.ShipmentStatus,
    displayStatus: row.DisplayStatus, reason: row.Reason, destination: row.Destination,
    createdAt: iso(row.ExternalCreatedAt), updatedAt: iso(row.ExternalUpdatedAt),
    deliveredAt: iso(row.DeliveredAt), syncedAt: iso(row.SyncedAt)!, items };
}

async function loadItems(returnIds: number[]) {
  if (!returnIds.length) return new Map<number, MeliReturnItem[]>();
  const pool = await getPool();
  const request = pool.request();
  const placeholders = returnIds.map((id, index) => {
    request.input(`id${index}`, sql.BigInt, id);
    return `@id${index}`;
  });
  const result = await request.query<ItemRow>(prefixSqlBatch(`
    SELECT Id, ReturnDbId, ItemId, VariationId, Sku, SkuSource, Title, Variation, ImageUrl, SoldQuantity, ReturnedQuantity
    FROM dbo.Ges_MeliReturnItem WITH (NOLOCK)
    WHERE ReturnDbId IN (${placeholders.join(",")}) ORDER BY Id;
  `));
  const map = new Map<number, MeliReturnItem[]>();
  for (const row of result.recordset) map.set(row.ReturnDbId, [...(map.get(row.ReturnDbId) ?? []), mapItem(row)]);
  return map;
}

export async function listReturns(params: {
  appKey: MeliAppKey; page: number; pageSize: number; search?: string; status?: string; from?: string; to?: string;
}): Promise<MeliReturnListResult> {
  try {
    const account = await getAccountByAppKey(params.appKey);
    if (!account) return { items: [], page: params.page, pageSize: params.pageSize, total: 0, totalPages: 1 };
    const pool = await getPool();
    const request = pool.request()
      .input("sellerId", sql.NVarChar(40), account.SellerId)
      .input("offset", sql.Int, (params.page - 1) * params.pageSize)
      .input("pageSize", sql.Int, params.pageSize)
      .input("search", sql.NVarChar(180), params.search?.trim() || null)
      .input("searchNormalized", sql.NVarChar(180), params.search ? params.search.replace(/[\s-]+/g, "").toUpperCase() : null)
      .input("status", sql.NVarChar(80), params.status?.trim() || null)
      .input("from", sql.DateTime2, params.from ? new Date(`${params.from}T00:00:00Z`) : null)
      .input("to", sql.DateTime2, params.to ? new Date(`${params.to}T23:59:59.999Z`) : null);
    const result = await request.query<ReturnRow>(prefixSqlBatch(`
      SELECT r.*, COUNT(*) OVER() AS TotalRows
      FROM dbo.Ges_MeliReturn r WITH (NOLOCK)
      WHERE r.SellerId = @sellerId
        AND (@status IS NULL OR r.DisplayStatus = @status)
        AND (@from IS NULL OR COALESCE(r.ExternalCreatedAt, r.SyncedAt) >= @from)
        AND (@to IS NULL OR COALESCE(r.ExternalCreatedAt, r.SyncedAt) <= @to)
        AND (@search IS NULL OR r.TrackingNormalized = @searchNormalized OR r.ReturnId = @search
          OR r.ClaimId = @search OR r.OrderId = @search OR r.ShipmentId = @search
          OR EXISTS (SELECT 1 FROM dbo.Ges_MeliReturnItem i WITH (NOLOCK) WHERE i.ReturnDbId = r.Id AND i.Sku LIKE N'%' + @search + N'%'))
      ORDER BY COALESCE(r.ExternalUpdatedAt, r.ExternalCreatedAt, r.SyncedAt) DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
    `));
    const itemMap = await loadItems(result.recordset.map((row) => row.Id));
    const total = Number(result.recordset[0]?.TotalRows ?? 0);
    return { items: result.recordset.map((row) => mapReturn(row, itemMap.get(row.Id) ?? [])),
      page: params.page, pageSize: params.pageSize, total, totalPages: Math.max(1, Math.ceil(total / params.pageSize)) };
  } catch (error) {
    schemaError(error);
  }
}

export async function findReturnsByLookup(appKey: MeliAppKey, value: string) {
  try {
    const account = await getAccountByAppKey(appKey);
    if (!account) return [];
    const pool = await getPool();
    const normalized = value.replace(/[\s-]+/g, "").toUpperCase();
    const result = await pool.request()
      .input("sellerId", sql.NVarChar(40), account.SellerId)
      .input("value", sql.NVarChar(180), value.trim())
      .input("normalized", sql.NVarChar(180), normalized)
      .query<ReturnRow>(prefixSqlBatch(`
        SELECT TOP (20) * FROM dbo.Ges_MeliReturn WITH (NOLOCK)
        WHERE SellerId = @sellerId
          AND (TrackingNormalized = @normalized OR ReturnId = @value OR ClaimId = @value OR ShipmentId = @value)
        ORDER BY COALESCE(ExternalUpdatedAt, ExternalCreatedAt, SyncedAt) DESC;
      `));
    const itemMap = await loadItems(result.recordset.map((row) => row.Id));
    return result.recordset.map((row) => mapReturn(row, itemMap.get(row.Id) ?? []));
  } catch (error) {
    schemaError(error);
  }
}

export async function getReturnByExternalId(appKey: MeliAppKey, returnId: string) {
  const results = await findReturnsByLookup(appKey, returnId);
  return results.find((item) => item.returnId === returnId) ?? null;
}

export async function createSyncRun(accountId: number, mode: string, cursorFrom: Date) {
  const pool = await getPool();
  const result = await pool.request().input("accountId", sql.BigInt, accountId)
    .input("mode", sql.NVarChar(30), mode).input("cursorFrom", sql.DateTime2, cursorFrom)
    .query<{ Id: number }>(prefixSqlBatch(`
      INSERT dbo.Ges_MeliSyncRun (AccountId, Mode, Status, CursorFrom) OUTPUT INSERTED.Id
      VALUES (@accountId, @mode, N'RUNNING', @cursorFrom);
    `));
  return result.recordset[0].Id;
}

export async function finishSyncRun(id: number, input: { status: string; read: number; updated: number; failed: number; cursorTo: Date; error?: string | null }) {
  const pool = await getPool();
  await pool.request().input("id", sql.BigInt, id).input("status", sql.NVarChar(30), input.status)
    .input("read", sql.Int, input.read).input("updated", sql.Int, input.updated).input("failed", sql.Int, input.failed)
    .input("cursorTo", sql.DateTime2, input.cursorTo).input("error", sql.NVarChar(2000), input.error?.slice(0, 2000) ?? null)
    .query(prefixSqlBatch(`
      UPDATE dbo.Ges_MeliSyncRun SET Status=@status, RecordsRead=@read, RecordsUpdated=@updated,
        RecordsFailed=@failed, CursorTo=@cursorTo, ErrorDetail=@error, FinishedAt=SYSUTCDATETIME() WHERE Id=@id;
      IF @status IN (N'SUCCESS', N'PARTIAL')
      BEGIN
        MERGE dbo.Ges_MeliSyncCursor AS target
        USING (SELECT r.AccountId FROM dbo.Ges_MeliSyncRun r WHERE r.Id=@id AND r.AccountId IS NOT NULL) AS source
          ON target.AccountId=source.AccountId
        WHEN MATCHED THEN UPDATE SET CursorTo=@cursorTo, UpdatedAt=SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (AccountId, CursorTo) VALUES (source.AccountId, @cursorTo);
      END;
    `));
}

export async function getSyncWatermark(accountId: number) {
  const pool = await getPool();
  const result = await pool.request().input("accountId", sql.BigInt, accountId).query<{ CursorTo: Date }>(prefixSqlBatch(`
    SELECT CursorTo FROM dbo.Ges_MeliSyncCursor WITH (NOLOCK) WHERE AccountId=@accountId;
  `));
  return result.recordset[0]?.CursorTo ?? null;
}

export async function withSyncLock<T>(accountId: number, work: () => Promise<T>): Promise<T | null> {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const lock = await new sql.Request(transaction)
      .input("lockResource", sql.NVarChar(255), `Ges_MeliReturns_Sync:${accountId}`)
      .query<{ Result: number }>(prefixSqlBatch(`
      DECLARE @result INT;
      EXEC @result = sys.sp_getapplock @Resource=@lockResource, @LockMode=N'Exclusive', @LockOwner=N'Transaction', @LockTimeout=0;
      SELECT @result AS Result;
    `));
    if (Number(lock.recordset[0]?.Result ?? -1) < 0) {
      await transaction.rollback();
      return null;
    }
    const result = await work();
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}
