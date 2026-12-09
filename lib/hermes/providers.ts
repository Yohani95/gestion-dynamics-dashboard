import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { getHermesApiConfig, getHermesCoreConfig } from "./config";
import { isExcludedVtexAuditStatus, normalizeOrder } from "./normalization";
import { getHermesOrderDirect } from "./database";
import {
  getDynamicsOrderFromGestion,
  getFulfillmentOrderFromGestion,
  getSatOrderFromGestion,
  isBuiltinSqlSource,
} from "./gestionStages";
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

/** Parte un día de Santiago en tramos para que cada consulta quepa en el tiempo del proxy. */
export function getSantiagoDaySlice(day: string, part: number, parts: number) {
  const start = Date.parse(getSantiagoUtc(day));
  const end = Date.parse(getSantiagoUtc(day, true));
  const span = Math.max(1, end - start);
  const fromMs = start + Math.floor((span * part) / parts);
  const toMs = part >= parts - 1 ? end : start + Math.floor((span * (part + 1)) / parts) - 1;
  return {
    fromIso: new Date(fromMs).toISOString(),
    toIso: new Date(Math.max(fromMs, toMs)).toISOString(),
  };
}

async function readJson(response: Response) {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text) as unknown; } catch { return text; }
}

const VTEX_PAGE_SIZE = 100;
/** La API OMS rechaza page > 30 ("Maximum page exceeded, refine the filter"). */
const VTEX_MAX_PAGES = 30;
const VTEX_MAX_ORDERS = VTEX_PAGE_SIZE * VTEX_MAX_PAGES;

async function fetchVtexOrderPage(
  config: HermesBannerConfig,
  fromIso: string,
  toIso: string,
  page: number,
) {
  const url = new URL(`https://${config.vtexAccount}.vtexcommercestable.com.br/api/oms/pvt/orders`);
  url.searchParams.set("f_creationDate", `creationDate:[${fromIso} TO ${toIso}]`);
  url.searchParams.set("orderBy", "creationDate,asc");
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(VTEX_PAGE_SIZE));
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetch(url, {
      headers: {
        "X-VTEX-API-AppKey": config.vtexAppKey,
        "X-VTEX-API-AppToken": config.vtexAppToken,
        ...noStoreHeaders(),
      },
      cache: "no-store",
    });
    if (response.status !== 429 || attempt === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  if (!response) throw new SourceUnavailableError(`VTEX ${config.bannerCode} no respondió.`);
  if (response.status === 429) {
    throw new SourceUnavailableError(`VTEX ${config.bannerCode} limitó temporalmente la consulta (429).`);
  }
  if (!response.ok) throw new SourceUnavailableError(`VTEX ${config.bannerCode} respondió ${response.status}.`);
  const payload = await readJson(response);
  const envelope = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const list = Array.isArray(envelope.list) ? envelope.list : Array.isArray(payload) ? payload : [];
  const paging = envelope.paging && typeof envelope.paging === "object" ? envelope.paging as Record<string, unknown> : {};
  const total = Number(paging.total);
  const pages = Number(paging.pages ?? page);
  return {
    list,
    total: Number.isFinite(total) ? total : list.length,
    pages: Number.isFinite(pages) ? pages : page,
  };
}

/**
 * Si el rango supera 3000 pedidos, VTEX no entrega la página 31.
 * Se parte el intervalo de fechas hasta que cada ventana quepa en 30 páginas.
 */
async function listVtexOrdersInWindow(
  config: HermesBannerConfig,
  fromIso: string,
  toIso: string,
  depth: number,
): Promise<NormalizedOrder[]> {
  const first = await fetchVtexOrderPage(config, fromIso, toIso, 1);
  const hitPageCap =
    first.list.length >= VTEX_PAGE_SIZE &&
    first.pages >= VTEX_MAX_PAGES &&
    first.total >= VTEX_MAX_ORDERS;
  const overflow = first.total > VTEX_MAX_ORDERS || first.pages > VTEX_MAX_PAGES || hitPageCap;
  if (overflow) {
    const start = Date.parse(fromIso);
    const end = Date.parse(toIso);
    if (Number.isFinite(start) && Number.isFinite(end) && end - start > 1 && depth < 24) {
      const midIso = new Date(start + Math.floor((end - start) / 2)).toISOString();
      const left = await listVtexOrdersInWindow(config, fromIso, midIso, depth + 1);
      if (midIso >= toIso) return left;
      const right = await listVtexOrdersInWindow(config, midIso, toIso, depth + 1);
      return [...left, ...right];
    }
    throw new SourceUnavailableError(
      `VTEX ${config.bannerCode} devolvió ${first.total} pedidos y la API solo permite ${VTEX_MAX_ORDERS} por consulta.`,
    );
  }

  const items = first.list.map((item) => normalizeOrder(item, config.bannerCode, config.fulfillmentPolicy));
  const lastPage = Math.min(VTEX_MAX_PAGES, Math.max(1, first.pages));
  const pageNumbers = Array.from({ length: Math.max(0, lastPage - 1) }, (_, index) => index + 2);
  let nextPage = 0;
  const workers = Array.from({ length: Math.min(4, pageNumbers.length) }, async () => {
    while (nextPage < pageNumbers.length) {
      const page = pageNumbers[nextPage];
      nextPage += 1;
      const next = await fetchVtexOrderPage(config, fromIso, toIso, page);
      items.push(...next.list.map((item) => normalizeOrder(item, config.bannerCode, config.fulfillmentPolicy)));
    }
  });
  await Promise.all(workers);
  return items;
}

export async function listVtexOrders(
  config: HermesBannerConfig,
  from: string,
  to: string,
  bounds?: { fromIso: string; toIso: string },
) {
  if (!config.vtexAccount || !config.vtexAppKey || !config.vtexAppToken) {
    throw new SourceUnavailableError(`VTEX ${config.bannerCode} no está configurado.`);
  }
  const fromIso = bounds?.fromIso ?? getSantiagoUtc(from);
  const toIso = bounds?.toIso ?? getSantiagoUtc(to, true);
  const items = await listVtexOrdersInWindow(config, fromIso, toIso, 0);
  const seen = new Set<string>();
  const unique: NormalizedOrder[] = [];
  for (const order of items) {
    if (order.orderId) {
      if (seen.has(order.orderId)) continue;
      seen.add(order.orderId);
    }
    unique.push(order);
  }
  // Auditoría VTEX vs HERMES: no considerar canceled / payment-pending.
  return unique.filter((order) => !isExcludedVtexAuditStatus(order.status));
}

export async function getVtexOrder(config: HermesBannerConfig, orderId: string) {
  const response = await fetch(`https://${config.vtexAccount}.vtexcommercestable.com.br/api/oms/pvt/orders/${encodeURIComponent(orderId)}`, {
    headers: { "X-VTEX-API-AppKey": config.vtexAppKey, "X-VTEX-API-AppToken": config.vtexAppToken, ...noStoreHeaders() },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new SourceUnavailableError(`VTEX respondió ${response.status}.`);
  return normalizeOrder(await readJson(response), config.bannerCode, config.fulfillmentPolicy, orderId);
}

async function fetchVtexCatalog(config: HermesBannerConfig, path: string) {
  if (!config.vtexAccount || !config.vtexAppKey || !config.vtexAppToken) {
    throw new SourceUnavailableError(`VTEX Catalog ${config.bannerCode} no está configurado.`);
  }
  const response = await fetch(
    `https://${config.vtexAccount}.vtexcommercestable.com.br${path}`,
    {
      headers: {
        "X-VTEX-API-AppKey": config.vtexAppKey,
        "X-VTEX-API-AppToken": config.vtexAppToken,
        ...noStoreHeaders(),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (response.status === 404) return null;
  const payload = await readJson(response);
  if (!response.ok) {
    const detail =
      typeof payload === "string"
        ? payload.slice(0, 240)
        : `HTTP ${response.status}`;
    throw new SourceUnavailableError(`VTEX Catalog respondió ${response.status}: ${detail}`);
  }
  return payload;
}

export function getVtexSkuById(config: HermesBannerConfig, skuId: string) {
  return fetchVtexCatalog(
    config,
    `/api/catalog_system/pvt/sku/stockkeepingunitbyid/${encodeURIComponent(skuId)}`,
  );
}

export function getVtexSkuByEan(config: HermesBannerConfig, ean: string) {
  return fetchVtexCatalog(
    config,
    `/api/catalog_system/pvt/sku/stockkeepingunitbyean/${encodeURIComponent(ean)}`,
  );
}

async function hermesFetch(path: string, init?: RequestInit) {
  const config = getHermesApiConfig();
  if (!config.baseUrl) throw new SourceUnavailableError("API HERMES no configurada.");
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init,
    cache: "no-store",
    signal: init?.signal ?? AbortSignal.timeout(30_000),
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { "X-HERMES-DASHBOARD-API-KEY": config.apiKey } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new SourceUnavailableError(`HERMES respondió ${response.status}.`);
  return readJson(response);
}

let hermesCoreToken: { value: string; expiresAt: number } | null = null;

async function authenticateHermesCore() {
  const config = getHermesCoreConfig();
  if (!config.baseUrl || !config.username || !config.password) {
    throw new SourceUnavailableError("Hermes Core directo no está configurado.");
  }
  if (hermesCoreToken && hermesCoreToken.expiresAt > Date.now() + 300_000) {
    return hermesCoreToken.value;
  }
  const response = await fetch(`${config.baseUrl}/login/authenticate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...noStoreHeaders() },
    body: JSON.stringify({ userName: config.username, password: config.password }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    throw new SourceUnavailableError(`Hermes Core no pudo autenticar (${response.status}).`);
  }
  const token =
    typeof payload === "string"
      ? payload
      : payload && typeof payload === "object" && "token" in payload
        ? String((payload as { token: unknown }).token ?? "")
        : "";
  if (!token) throw new SourceUnavailableError("Hermes Core no devolvió token.");
  hermesCoreToken = { value: token, expiresAt: Date.now() + 23 * 60 * 60_000 };
  return token;
}

async function hermesCoreFetch(path: string, init?: RequestInit) {
  const config = getHermesCoreConfig();
  if (!config.baseUrl) throw new SourceUnavailableError("Hermes Core directo no está configurado.");

  const send = async (token: string) =>
    fetch(`${config.baseUrl}/${path.replace(/^\/+/, "")}`, {
      ...init,
      cache: "no-store",
      signal: init?.signal ?? AbortSignal.timeout(20_000),
      headers: {
        "Content-Type": "application/json",
        "core-token": token,
        ...noStoreHeaders(),
        ...(init?.headers ?? {}),
      },
    });

  let response = await send(await authenticateHermesCore());
  if (response.status === 403) {
    hermesCoreToken = null;
    response = await send(await authenticateHermesCore());
  }
  if (response.status === 404) return null;
  const payload = await readJson(response);
  if (!response.ok) {
    throw new SourceUnavailableError(`Hermes Core respondió ${response.status}.`);
  }
  return payload;
}

export async function getHermesOrder(config: HermesBannerConfig, orderId: string) {
  try { return await getHermesOrderDirect(config, orderId); }
  catch (error) { throw new SourceUnavailableError(error instanceof Error ? error.message : "Base HERMES no disponible."); }
}

function parseNestedJson(value: unknown) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export async function getModdoOrderLive(config: HermesBannerConfig, orderId: string, signal?: AbortSignal) {
  const api = getHermesApiConfig();
  const init = signal ? { signal } : undefined;
  const value = api.baseUrl
    ? await hermesFetch(
        `/api/v1/moddo/validate/orders/${encodeURIComponent(orderId)}?idSite=${encodeURIComponent(config.idSite)}`,
        init,
      )
    : await hermesCoreFetch(
        `/rest/orders/idSite/${encodeURIComponent(config.idSite)}/${encodeURIComponent(orderId)}`,
        init,
      );
  return parseNestedJson(value);
}

export async function searchModdoProducts(config: HermesBannerConfig, text: string) {
  const api = getHermesApiConfig();
  const value = api.baseUrl
    ? await hermesFetch("/api/v1/moddo/validate/products/search", {
        method: "POST",
        body: JSON.stringify({ idSite: config.idSite, text }),
      })
    : await hermesCoreFetch(
        `/rest/products/search/idSite/${encodeURIComponent(config.idSite)}`,
        {
          method: "POST",
          body: JSON.stringify({ text }),
        },
      );
  return parseNestedJson(value);
}

function safeViewName(value: string) {
  if (!/^(?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new SourceUnavailableError("Vista de conciliación SQL inválida.");
  return value.split(".").map((part) => `[${part}]`).join(".");
}

function resolveSqlSource(envName: string, bannerCode: string) {
  return process.env[`${envName}_${bannerCode}`]?.trim() || process.env[envName]?.trim() || "";
}

async function getSqlStage(config: HermesBannerConfig, orderId: string, envName: string, stage: string) {
  const view = resolveSqlSource(envName, config.bannerCode);
  if (!view) throw new SourceUnavailableError(`${stage} ${config.bannerCode} no está configurado.`);
  if (isBuiltinSqlSource(view)) {
    throw new SourceUnavailableError(`${stage} usa adaptador builtin; no consultar como vista.`);
  }
  const pool = await getPool(config.instance);
  const result = await pool.request().input("OrderId", sql.NVarChar(100), orderId).query(prefixSqlBatch(`
    SELECT TOP (1) * FROM ${safeViewName(view)} WITH (NOLOCK)
    WHERE CONVERT(NVARCHAR(100), OrderId) = @OrderId OR CONVERT(NVARCHAR(100), OrderGroup) = @OrderId
    ORDER BY CreatedAt DESC;
  `));
  const row = result.recordset[0] as unknown;
  return row ? normalizeOrder(row, config.bannerCode, config.fulfillmentPolicy, orderId) : null;
}

export async function getSatOrder(config: HermesBannerConfig, orderId: string) {
  const source = resolveSqlSource("HERMES_SAT_ORDER_VIEW", config.bannerCode);
  if (!source) throw new SourceUnavailableError(`SAT ${config.bannerCode} no está configurado.`);
  if (isBuiltinSqlSource(source)) {
    try {
      return await getSatOrderFromGestion(config, orderId);
    } catch (error) {
      throw new SourceUnavailableError(error instanceof Error ? error.message : "SAT Gestion no disponible.");
    }
  }
  return getSqlStage(config, orderId, "HERMES_SAT_ORDER_VIEW", "SAT");
}

export async function getDynamicsOrder(config: HermesBannerConfig, orderId: string) {
  const source = resolveSqlSource("HERMES_DYNAMICS_ORDER_VIEW", config.bannerCode);
  if (!source) throw new SourceUnavailableError(`Dynamics ${config.bannerCode} no está configurado.`);
  if (isBuiltinSqlSource(source)) {
    try {
      return await getDynamicsOrderFromGestion(config, orderId);
    } catch (error) {
      throw new SourceUnavailableError(error instanceof Error ? error.message : "Dynamics Gestion no disponible.");
    }
  }
  return getSqlStage(config, orderId, "HERMES_DYNAMICS_ORDER_VIEW", "Dynamics");
}

export async function getFulfillmentOrder(config: HermesBannerConfig, orderId: string) {
  const source = resolveSqlSource("HERMES_FULFILLMENT_ORDER_VIEW", config.bannerCode);
  if (!source) throw new SourceUnavailableError(`Destino final ${config.bannerCode} no está configurado.`);
  if (isBuiltinSqlSource(source)) {
    try {
      return await getFulfillmentOrderFromGestion(config, orderId);
    } catch (error) {
      throw new SourceUnavailableError(error instanceof Error ? error.message : "Destino final Gestion no disponible.");
    }
  }
  return getSqlStage(config, orderId, "HERMES_FULFILLMENT_ORDER_VIEW", "Destino final");
}

export const fetchHermesDashboard = hermesFetch;
