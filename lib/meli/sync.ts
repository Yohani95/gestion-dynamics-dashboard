import "server-only";
import { createSyncRun, finishSyncRun, getAccountByAppKey, getConnectedAccounts, getSyncWatermark, upsertReturn, withSyncLock } from "./database";
import { meliGet } from "./client";
import type { MeliAppKey } from "./config";
import { asArray, asObject, normalizeMeliReturn, text } from "./normalization";

export type MeliSyncMode = "initial" | "incremental" | "reconcile";

function dateRange(mode: MeliSyncMode, watermark: Date | null) {
  const now = new Date();
  if (mode === "initial") return { from: new Date(now.getTime() - 15 * 86400_000), to: now, field: "date_created" };
  if (mode === "reconcile") return { from: new Date(now.getTime() - 15 * 86400_000), to: now, field: "last_updated" };
  const fallback = new Date(now.getTime() - 15 * 86400_000);
  return { from: new Date((watermark ?? fallback).getTime() - 15 * 60_000), to: now, field: "last_updated" };
}

async function loadClaims(appKey: MeliAppKey, from: Date, to: Date, field: string) {
  const claims: unknown[] = [];
  const limit = 50;
  for (let offset = 0; ; offset += limit) {
    const params = new URLSearchParams({ type: "returns", limit: String(limit), offset: String(offset), range: `${field}:after:${from.toISOString()},before:${to.toISOString()}`, sort: "last_updated:asc" });
    const payload = asObject(await meliGet(appKey, `/post-purchase/v1/claims/search?${params}`));
    const page = asArray(payload.data);
    claims.push(...page);
    const total = Number(asObject(payload.paging).total ?? claims.length);
    if (!page.length || claims.length >= total) break;
  }
  return claims;
}

function firstReturn(payload: unknown) {
  if (Array.isArray(payload)) return payload[0] ?? null;
  const object = asObject(payload);
  const data = asArray(object.data);
  return data[0] ?? (Object.keys(object).length ? object : null);
}

async function hydrateClaim(appKey: MeliAppKey, sellerId: string, rawClaim: unknown) {
  const summary = asObject(rawClaim);
  const claimId = text(summary.id);
  if (!claimId) throw new Error("Claim sin identificador.");
  const claim = await meliGet(appKey, `/post-purchase/v1/claims/${encodeURIComponent(claimId)}`) ?? summary;
  const detail = await meliGet(appKey, `/post-purchase/v1/claims/${encodeURIComponent(claimId)}/detail`, true);
  const returnPayload = await meliGet(appKey, `/post-purchase/v2/claims/${encodeURIComponent(claimId)}/returns`, true);
  const returnData = firstReturn(returnPayload);
  if (!returnData) return null;
  const claimObject = asObject(claim);
  const returnObject = asObject(returnData);
  const orderId = text(returnObject.order_id) || (claimObject.resource === "order" ? text(claimObject.resource_id) : null) || text(claimObject.order_id);
  if (!orderId) throw new Error(`Claim ${claimId} sin Order ID.`);
  const order = await meliGet(appKey, `/orders/${encodeURIComponent(orderId)}`);
  const shipmentEntry = asObject(asArray(returnObject.shipments)[0]);
  const shipmentId = text(shipmentEntry.shipment_id) || text(shipmentEntry.id);
  const shipment = shipmentId ? await meliGet(appKey, `/shipments/${encodeURIComponent(shipmentId)}`, true) : null;
  return normalizeMeliReturn({ sellerId, claim, detail, returnData, order, shipment });
}

async function executeAccountSync(appKey: MeliAppKey, mode: MeliSyncMode) {
  const account = await getAccountByAppKey(appKey);
  if (!account) throw new Error(`La cuenta ${appKey} no esta conectada.`);
  const range = dateRange(mode, await getSyncWatermark(account.Id));
  const runId = await createSyncRun(account.Id, mode, range.from);
  let read = 0;
  let updated = 0;
  let failed = 0;
  const errors: string[] = [];
  try {
    const claims = await loadClaims(appKey, range.from, range.to, range.field);
    read = claims.length;
    for (const claim of claims) {
      try {
        const normalized = await hydrateClaim(appKey, account.SellerId, claim);
        if (normalized) {
          await upsertReturn(normalized);
          updated += 1;
        }
      } catch (error) {
        failed += 1;
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    const status = failed === 0 ? "SUCCESS" : updated > 0 ? "PARTIAL" : "FAILED";
    await finishSyncRun(runId, { status, read, updated, failed, cursorTo: range.to, error: errors.slice(0, 3).join(" | ") || null });
    return { appKey, runId, status, read, updated, failed, from: range.from.toISOString(), to: range.to.toISOString() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishSyncRun(runId, { status: "FAILED", read, updated, failed: Math.max(1, failed), cursorTo: range.to, error: message });
    throw error;
  }
}

async function syncOne(appKey: MeliAppKey, mode: MeliSyncMode) {
  const account = await getAccountByAppKey(appKey);
  if (!account) throw new Error(`La cuenta ${appKey} no esta conectada.`);
  const result = await withSyncLock(account.Id, () => executeAccountSync(appKey, mode));
  return result ?? { appKey, status: "SKIPPED", reason: "Ya existe una sincronizacion en curso." };
}

export async function syncMeliReturns(mode: MeliSyncMode = "incremental", appKey?: MeliAppKey) {
  if (appKey) return syncOne(appKey, mode);
  const accounts = await getConnectedAccounts();
  const results: Array<Record<string, unknown>> = [];
  for (const account of accounts) {
    try {
      results.push(await syncOne(account.AppKey, mode));
    } catch (error) {
      results.push({ appKey: account.AppKey, status: "FAILED", error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { status: results.some((result) => result.status === "FAILED") ? "PARTIAL" : "SUCCESS", accounts: results };
}
