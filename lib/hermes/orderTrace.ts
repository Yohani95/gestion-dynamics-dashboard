import "server-only";
import { getBannerConfig } from "./config";
import { findHermesTraceRecord } from "./database";
import { getModdoOrderLive, getVtexOrder } from "./providers";
import { asRecord } from "./normalization";
import { createModdoTraceClient, createVtexTraceClient } from "./traceClients";
import { findGestionTrace, findTraceDispatches } from "./traceGestion";
import { findEitStockCaptures } from "./traceEitStock";
import { buildEitTrace, matchTraceLine, snapshotBefore, traceIso, traceNumber, traceText } from "./traceModel";
import type { OrderTrace, StockEvent, StockSnapshot, TraceLine } from "./traceTypes";

type Options = { moddoWarehouse?: string; vtexWarehouse?: string };
const unavailable = (message: string): StockSnapshot => ({ status: "unavailable", event: null, message });
const message = (error: unknown) => error instanceof Error ? error.message : "Fuente no disponible.";

export async function traceOrder(banner: string, requestedId: string, options: Options = {}): Promise<OrderTrace> {
  const config = getBannerConfig(banner);
  if (!config) throw new Error("Banner inválido.");
  const warnings: string[] = [];
  const gestion = await findGestionTrace(config, requestedId).catch(() => { warnings.push("Gestión no respondió; los hitos de boleta/EIT pueden estar incompletos."); return null; });
  const hermes = await findHermesTraceRecord(gestion?.moddoId || requestedId, config.idSite).catch(() => { warnings.push("HermesDb no respondió."); return null; });
  let moddoRaw = asRecord(hermes?.rawJson);
  if (!Array.isArray(moddoRaw.lines)) {
    try {
      const response = await getModdoOrderLive(config, gestion?.moddoId || requestedId);
      const orders = Array.isArray(response) ? response : [response];
      moddoRaw = asRecord(orders.find(x => String(asRecord(x).idSiteOriginal ?? asRecord(x).idSite) === config.idSite));
    } catch { warnings.push("No se pudo consultar el pedido vivo en MODDO."); }
  }
  const originalId = gestion?.vtexId || traceText(moddoRaw.originalOrderNumber) || requestedId;
  const vtex = await getVtexOrder(config, originalId).catch(() => { warnings.push("VTEX no respondió para este pedido; la fecha de referencia puede provenir de MODDO."); return null; });
  if (!gestion && !hermes && !vtex && !Array.isArray(moddoRaw.lines)) throw new Error(warnings.length ? "No se pudo localizar el pedido: hay fuentes sin conexión. Intenta su número MODDO o VTEX, o revisa la conexión a Gestión." : "Pedido no encontrado en las fuentes del banner seleccionado.");
  const referenceAt = traceIso(asRecord(vtex?.rawJson).creationDate) || traceIso(moddoRaw.dateIso) || traceIso(hermes?.orderDateUtc);
  const moddoLines = (Array.isArray(moddoRaw.lines) ? moddoRaw.lines : []).map(x => {
    const row = asRecord(x);
    return { sku: traceText(row.sku) || "", ean: traceText(row.ean), quantity: traceNumber(row.quantity) ?? 0, productId: traceText(row.idProduct), warehouse: traceText(row.storeId) };
  });
  const rawVtex = asRecord(vtex?.rawJson);
  const vtexItems = (Array.isArray(rawVtex.items) ? rawVtex.items : []).map(x => {
    const row = asRecord(x); return { sku: traceText(row.refId) || "", ean: traceText(row.ean), id: traceText(row.id), quantity: traceNumber(row.quantity) ?? 0 };
  });
  const baseLines = gestion?.lines.length ? gestion.lines : moddoLines.length ? moddoLines : vtexItems;
  if (baseLines.length > 50) throw new Error("El pedido supera 50 líneas; consulta sus subpedidos para ver la trazabilidad.");
  if (!baseLines.length) warnings.push("El pedido no tiene líneas identificables en las fuentes disponibles.");
  const [moddoClient, vtexClient] = await Promise.allSettled([createModdoTraceClient(), createVtexTraceClient(config)]);
  const moddoCalls = new Map<string, Promise<StockEvent[]>>();
  const vtexCalls = new Map<string, Promise<StockEvent[]>>();
  // Do not start more than three lines at a time; reuse each product/bodega request.
  const lines: TraceLine[] = []; let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(3, baseLines.length) }, async () => {
    while (cursor < baseLines.length) {
      const base = baseLines[cursor++];
      const m = matchTraceLine(moddoLines, base.ean, base.sku);
      const v = matchTraceLine(vtexItems, base.ean, base.sku);
      const moddoWarehouse = options.moddoWarehouse || process.env[`HERMES_${banner}_TRACE_WAREHOUSE`]?.trim() || (m?.warehouse !== "NO STOCK" ? m?.warehouse : null) || null;
      const vtexWarehouse = options.vtexWarehouse || process.env[`VTEX_${banner}_TRACE_WAREHOUSE`]?.trim() || (vtexClient.status === "fulfilled" && vtexClient.value.warehouses.length === 1 ? vtexClient.value.warehouses[0] : null);
      const moddoKey = `${m?.productId}|${moddoWarehouse}`;
      const vtexKey = `${v?.id}|${vtexWarehouse}`;
      if (m?.productId && moddoWarehouse && moddoClient.status === "fulfilled" && !moddoCalls.has(moddoKey)) moddoCalls.set(moddoKey, moddoClient.value(m.productId, moddoWarehouse));
      if (base.ean && v?.id && vtexWarehouse && vtexClient.status === "fulfilled" && !vtexCalls.has(vtexKey)) vtexCalls.set(vtexKey, vtexClient.value.history(v.id, base.ean, vtexWarehouse));
      const [me, ve] = await Promise.allSettled([moddoCalls.get(moddoKey) || Promise.resolve([]), vtexCalls.get(vtexKey) || Promise.resolve([])]);
      const moddoEvents = me.status === "fulfilled" ? me.value.filter(x => x.ean === base.ean) : [];
      const vtexEvents = ve.status === "fulfilled" ? ve.value : [];
      const moddoError = moddoClient.status === "rejected" ? message(moddoClient.reason) : me.status === "rejected" ? message(me.reason) : null;
      const vtexError = vtexClient.status === "rejected" ? message(vtexClient.reason) : ve.status === "rejected" ? message(ve.reason) : null;
      const noSku = !v?.id ? "No se encontró el SKU VTEX por EAN." : !vtexWarehouse ? "Selecciona una bodega VTEX; hay varias o no se pudo resolver." : null;
      lines.push({ sku: base.sku, ean: base.ean, quantity: base.quantity, preparationStore: "preparationStore" in base ? base.preparationStore : null, vtexRef: v?.sku || null, moddoWarehouse, vtexWarehouse,
        moddo: moddoError ? unavailable(moddoError) : snapshotBefore(moddoEvents, referenceAt, base.ean, moddoWarehouse),
        moddoSync: moddoError ? unavailable(moddoError) : snapshotBefore(moddoEvents, referenceAt, base.ean, moddoWarehouse, true),
        vtex: vtexError || noSku ? unavailable(vtexError || noSku!) : snapshotBefore(vtexEvents, referenceAt, base.ean, vtexWarehouse),
        eitStock: null, sent: null, sentStatus: "missing", events: [...moddoEvents, ...vtexEvents].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) });
    }
  }));
  const targets = [...new Map(lines.filter(l => l.ean && l.moddoWarehouse).map(l => [`${l.ean}|${l.moddoWarehouse}`, { ean: l.ean!, warehouse: l.moddoWarehouse! }])).values()];
  if (referenceAt && lines.length) {
    try {
      const captures = await findEitStockCaptures(banner, referenceAt, lines.map(line => line.sku));
      for (const line of lines) line.eitStock = captures.get(line.sku) || null;
    } catch { warnings.push("No se pudo consultar el corte EIT; se utiliza el kardex MODDO como referencia cuando existe."); }
  }
  if (referenceAt && targets.length) {
    try {
      const dispatches = await findTraceDispatches(config.hermesBannerCode || banner, referenceAt, targets);
      for (const line of lines) { const sent = dispatches.find(x => x.ean === line.ean && x.warehouse === line.moddoWarehouse); line.sent = sent ? { stock: sent.stock, at: sent.at, httpStatus: sent.httpStatus } : null; line.sentStatus = sent ? "available" : "missing"; }
    } catch { warnings.push("No se pudieron consultar los payloads enviados; el kardex y VTEX conservan sus propios resultados."); lines.forEach(l => { l.sentStatus = "unavailable"; }); }
  }
  return { generatedAt: new Date().toISOString(), banner, requestedId, erpOrderId: gestion?.erpId || null,
    moddoOrderId: traceText(moddoRaw.orderNumber) || hermes?.orderNumber || gestion?.moddoId || null,
    vtexOrderId: vtex?.orderId || gestion?.vtexId || traceText(moddoRaw.originalOrderNumber), referenceAt, referenceSource: vtex ? "VTEX" : referenceAt ? "MODDO" : null,
    invoice: gestion?.invoice || { number: null, registeredAt: null }, eit: gestion?.eit || buildEitTrace({ ticket: null, sentAt: null, available: false }),
    delivery: gestion?.delivery || { guides: [], destinationStore: null },
    lines: lines.sort((a, b) => a.sku.localeCompare(b.sku)), warnings };
}
