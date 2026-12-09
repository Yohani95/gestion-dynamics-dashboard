import "server-only";
import { getHermesCoreConfig } from "./config";
import { asRecord } from "./normalization";
import { traceIso, traceNumber, traceText } from "./traceModel";
import type { HermesBannerConfig } from "./types";
import type { StockEvent } from "./traceTypes";

/** One request-local portal session. Never persist or return cookies or credentials. */
export async function createModdoTraceClient() {
  const config = getHermesCoreConfig();
  if (!config.baseUrl || !config.username || !config.password) throw new Error("Acceso al kardex MODDO no configurado.");
  const origin = new URL(config.baseUrl).origin;
  if (!origin.startsWith("https://")) throw new Error("El kardex requiere una conexión HTTPS a MODDO.");
  const cookies = new Map<string, string>();
  async function request(path: string, init: RequestInit = {}): Promise<string> {
    let url = new URL(path, origin);
    for (let hop = 0; hop < 5; hop++) {
      if (url.origin !== origin) throw new Error("MODDO redirigió a otro servidor; no se enviaron las credenciales.");
      const response = await fetch(url, { ...init, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(20_000), headers: { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...init.headers } });
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(";")[0]; const index = pair.indexOf("=");
        if (index > 0) cookies.set(pair.slice(0, index), pair.slice(index + 1));
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) throw new Error("Redirección MODDO inválida.");
        url = new URL(location, url);
        if ([301, 302, 303].includes(response.status)) init = {};
        continue;
      }
      if (!response.ok) throw new Error(`Kardex MODDO respondió HTTP ${response.status}.`);
      return new TextDecoder(/charset=iso-8859-1/i.test(response.headers.get("content-type") || "") ? "windows-1252" : "utf-8").decode(await response.arrayBuffer());
    }
    throw new Error("Demasiadas redirecciones en MODDO.");
  }
  const html = await request("/ecommerce-admin/");
  const form = html.match(/<form\b[^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
  if (!form) throw new Error("No se encontró el formulario de acceso al kardex MODDO.");
  const body = new URLSearchParams();
  for (const match of form[2].matchAll(/<input\b([^>]+)>/gi)) {
    const name = match[1].match(/name=["']([^"']+)["']/i)?.[1];
    const value = match[1].match(/value=["']([^"']*)["']/i)?.[1] ?? "";
    if (name) body.set(name, value);
  }
  body.set("login", config.username); body.set("password", config.password); body.set("metodo", "login");
  const home = await request(form[1], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (/name=["']loginForm/i.test(home)) throw new Error("MODDO no autorizó el acceso al kardex.");
  return async (productId: string, warehouse: string): Promise<StockEvent[]> => {
    const text = await request("/ecommerce-admin/productoPantalla.do?metodo=getKardex", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest" }, body: new URLSearchParams({ idProducto: productId, startDate: "", endDate: "", idTiendaExterno: warehouse, eanList: "" }) });
    let wrapper: Record<string, unknown>;
    try { wrapper = asRecord(JSON.parse(text)); } catch { throw new Error("MODDO devolvió una respuesta no válida para el kardex."); }
    let rows = wrapper.data;
    if (typeof rows === "string") { try { rows = JSON.parse(rows); } catch { throw new Error("Formato de kardex MODDO no válido."); } }
    if (!Array.isArray(rows)) throw new Error("MODDO no devolvió el historial de movimientos.");
    return rows.flatMap((value): StockEvent[] => {
      const row = asRecord(value); const at = traceIso(row.fecha); const ean = traceText(row.ean); const store = traceText(row.idTiendaExterno);
      if (!at || !ean || store !== warehouse) return [];
      return [{ source: "MODDO", at, ean, warehouse: store, stock: traceNumber(row.stock), stockBefore: null, unlimited: false, kind: traceText(row.tipoMovimiento) || "Movimiento MODDO" }];
    });
  };
}

export async function createVtexTraceClient(config: HermesBannerConfig) {
  if (!/^[a-z0-9-]+$/i.test(config.vtexAccount) || !config.vtexAppKey || !config.vtexAppToken) throw new Error("Acceso VTEX no configurado para el banner.");
  const headers: Record<string, string> = { "X-VTEX-API-AppKey": config.vtexAppKey, "X-VTEX-API-AppToken": config.vtexAppToken, "Content-Type": "application/json" };
  async function call(host: string, path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`https://${config.vtexAccount}.${host}${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store", signal: AbortSignal.timeout(20_000), redirect: "error" });
    if (!response.ok) throw new Error(`Historial VTEX respondió HTTP ${response.status}.`);
    try { return await response.json(); } catch { throw new Error("VTEX devolvió una respuesta no válida."); }
  }
  const [authRaw, warehouseRaw] = await Promise.all([
    call("vtexcommercestable.com.br", "/api/vtexid/apptoken/login", { appkey: config.vtexAppKey, apptoken: config.vtexAppToken }),
    call("vtexcommercestable.com.br", "/api/logistics/pvt/configuration/warehouses"),
  ]);
  const auth = asRecord(authRaw);
  if (typeof auth.token !== "string" || !auth.token) throw new Error("VTEX no autorizó la sesión de consulta de historial.");
  headers.VtexIdclientAutCookie = auth.token;
  headers.Cookie = `VtexIdclientAutCookie=${auth.token}; VtexIdclientAutCookie_${config.vtexAccount}=${auth.token}`;
  const warehouses = Array.isArray(warehouseRaw) ? warehouseRaw.map(asRecord).filter(x => x.isActive !== false).map(x => traceText(x.id)).filter((x): x is string => Boolean(x)) : [];
  return {
    warehouses,
    async history(skuId: string, ean: string, warehouse: string): Promise<StockEvent[]> {
      if (!warehouses.includes(warehouse)) throw new Error("La bodega VTEX no pertenece al banner o está inactiva.");
      const query = `query { productHistory(sku:${JSON.stringify(skuId)},warehouseId:${JSON.stringify(warehouse)},accountName:${JSON.stringify(config.vtexAccount)}) @context(provider:"vtex.inventory-graphql") { changelogHistory { date quantityBefore quantityAfter unlimitedAfter } } }`;
      const raw = asRecord(await call("myvtex.com", "/_v/private/graphql/v1", { query, variables: {} }));
      if (Array.isArray(raw.errors) && raw.errors.length) throw new Error("VTEX no permitió obtener el historial de este SKU; revisa el acceso de inventario.");
      const product = asRecord(asRecord(raw.data).productHistory);
      if (!Array.isArray(product.changelogHistory)) throw new Error("VTEX no devolvió un historial para el SKU.");
      return product.changelogHistory.flatMap((value): StockEvent[] => {
        const row = asRecord(value); const at = traceIso(row.date);
        return at ? [{ source: "VTEX", at, ean, warehouse, stock: traceNumber(row.quantityAfter), stockBefore: traceNumber(row.quantityBefore), unlimited: row.unlimitedAfter === true, kind: "Actualización de inventario" }] : [];
      });
    },
  };
}
