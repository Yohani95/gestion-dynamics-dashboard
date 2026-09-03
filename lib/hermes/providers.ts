import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { getHermesApiConfig } from "./config";
import { normalizeOrder } from "./normalization";
import { getHermesOrderDirect } from "./database";
import type { HermesBannerConfig, NormalizedOrder } from "./types";

export class SourceUnavailableError extends Error {}

function noStoreHeaders() {
  return { "Cache-Control": "no-store" };
}

function getSantiagoUtc(date: string, endOfDay = false) {
  const [year, month, day] = date.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0);
  let candidate = target;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  for (let i = 0; i < 2; i += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    candidate += target - represented;
  }
  return new Date(candidate).toISOString();
}

async function readJson(response: Response) {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text) as unknown; } catch { return text; }
}

export async function listVtexOrders(config: HermesBannerConfig, from: string, to: string) {
  if (!config.vtexAccount || !config.vtexAppKey || !config.vtexAppToken) {
    throw new SourceUnavailableError(`VTEX ${config.bannerCode} no está configurado.`);
  }
  const items: NormalizedOrder[] = [];
  for (let page = 1; page <= 30; page += 1) {
    const url = new URL(`https://${config.vtexAccount}.vtexcommercestable.com.br/api/oms/pvt/orders`);
    url.searchParams.set("f_creationDate", `creationDate:[${getSantiagoUtc(from)} TO ${getSantiagoUtc(to, true)}]`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", "100");
    const response = await fetch(url, { headers: { "X-VTEX-API-AppKey": config.vtexAppKey, "X-VTEX-API-AppToken": config.vtexAppToken, ...noStoreHeaders() }, cache: "no-store" });
    if (response.status === 429) throw new SourceUnavailableError(`VTEX ${config.bannerCode} limitó temporalmente la consulta (429).`);
    if (!response.ok) throw new SourceUnavailableError(`VTEX ${config.bannerCode} respondió ${response.status}.`);
    const payload = await readJson(response);
    const envelope = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const list = Array.isArray(envelope.list) ? envelope.list : Array.isArray(payload) ? payload : [];
    items.push(...list.map((item) => normalizeOrder(item, config.bannerCode, config.fulfillmentPolicy)));
    const paging = envelope.paging && typeof envelope.paging === "object" ? envelope.paging as Record<string, unknown> : {};
    const pages = Number(paging.pages ?? page);
    if (list.length < 100 || page >= pages) break;
  }
  return items;
}

export async function getVtexOrder(config: HermesBannerConfig, orderId: string) {
  const response = await fetch(`https://${config.vtexAccount}.vtexcommercestable.com.br/api/oms/pvt/orders/${encodeURIComponent(orderId)}`, {
    headers: { "X-VTEX-API-AppKey": config.vtexAppKey, "X-VTEX-API-AppToken": config.vtexAppToken, ...noStoreHeaders() }, cache: "no-store",
  });
  if (!response.ok) throw new SourceUnavailableError(`VTEX respondió ${response.status}.`);
  return normalizeOrder(await readJson(response), config.bannerCode, config.fulfillmentPolicy, orderId);
}

async function hermesFetch(path: string, init?: RequestInit) {
  const config = getHermesApiConfig();
  if (!config.baseUrl || !config.apiKey) throw new SourceUnavailableError("API HERMES no configurada.");
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init, cache: "no-store", headers: { "Content-Type": "application/json", "X-HERMES-DASHBOARD-API-KEY": config.apiKey, ...(init?.headers ?? {}) },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new SourceUnavailableError(`HERMES respondió ${response.status}.`);
  return readJson(response);
}

export async function getHermesOrder(config: HermesBannerConfig, orderId: string) {
  try { return await getHermesOrderDirect(config, orderId); }
  catch (error) { throw new SourceUnavailableError(error instanceof Error ? error.message : "Base HERMES no disponible."); }
}

function safeViewName(value: string) {
  if (!/^(?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new SourceUnavailableError("Vista de conciliación SQL inválida.");
  return value.split(".").map((part) => `[${part}]`).join(".");
}

async function getSqlStage(config: HermesBannerConfig, orderId: string, envName: string, stage: string) {
  const view = process.env[`${envName}_${config.bannerCode}`]?.trim() || process.env[envName]?.trim();
  if (!view) throw new SourceUnavailableError(`${stage} ${config.bannerCode} no está configurado.`);
  const pool = await getPool(config.instance);
  const result = await pool.request().input("OrderId", sql.NVarChar(100), orderId).query(prefixSqlBatch(`
    SELECT TOP (1) * FROM ${safeViewName(view)} WITH (NOLOCK)
    WHERE CONVERT(NVARCHAR(100), OrderId) = @OrderId OR CONVERT(NVARCHAR(100), OrderGroup) = @OrderId
    ORDER BY CreatedAt DESC;
  `));
  const row = result.recordset[0] as unknown;
  return row ? normalizeOrder(row, config.bannerCode, config.fulfillmentPolicy, orderId) : null;
}

export const getSatOrder = (config: HermesBannerConfig, orderId: string) => getSqlStage(config, orderId, "HERMES_SAT_ORDER_VIEW", "SAT");
export const getDynamicsOrder = (config: HermesBannerConfig, orderId: string) => getSqlStage(config, orderId, "HERMES_DYNAMICS_ORDER_VIEW", "Dynamics");
export const getFulfillmentOrder = (config: HermesBannerConfig, orderId: string) => getSqlStage(config, orderId, "HERMES_FULFILLMENT_ORDER_VIEW", "Destino final");

export const fetchHermesDashboard = hermesFetch;
