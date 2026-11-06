"use client";

import { FormEvent, useMemo, useState } from "react";
import { CheckCircle2, ImageOff, Search, Send, XCircle } from "lucide-react";
import JsonModal from "../components/JsonModal";
import StockCompareModal, { type HermesSupplyRow } from "../components/StockCompareModal";
import {
  useHermesViewState,
  type CatalogItem,
} from "../components/HermesViewState";

const fieldClass =
  "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm font-medium text-zinc-900 outline-none ring-zinc-900/10 placeholder:text-zinc-400 focus:ring-2";

export default function CatalogPage() {
  const { catalog, setCatalog } = useHermesViewState();
  const { query, banner, items, trace, stock, error } = catalog;
  const [loading, setLoading] = useState(false);
  const [payloadModal, setPayloadModal] = useState<{
    title: string;
    subtitle: string;
    value: unknown;
    loading: boolean;
  } | null>(null);
  const [stockModalOpen, setStockModalOpen] = useState(false);

  const hermesSupplies = useMemo<HermesSupplyRow[]>(() => {
    const dispatches = trace?.stockDispatches ?? [];
    const rows: HermesSupplyRow[] = [];
    for (const dispatch of dispatches) {
      for (const supply of dispatch.matchedSupplies ?? []) {
        rows.push({
          ean: supply.ean,
          stock: supply.stock,
          idTienda: supply.idTienda,
          when: dispatch.enqueuedAtUtc ?? dispatch.processedAtUtc ?? null,
          successful: dispatch.successful,
        });
      }
    }
    return rows;
  }, [trace]);

  const stockSummary = useMemo(() => {
    const diffs = stock.filter((row) => row.diff !== 0).length;
    const stores = new Set(stock.map((row) => `${row.entity ?? ""}|${row.store}`)).size;
    const entities = [...new Set(stock.map((row) => row.entityLabel || row.entity).filter(Boolean))];
    const hermesEans = new Set(hermesSupplies.map((row) => row.ean)).size;
    return { diffs, stores, entities, hermesEans, rows: stock.length };
  }, [stock, hermesSupplies]);

  async function search(event?: FormEvent) {
    event?.preventDefault();
    setLoading(true);
    setCatalog({ error: "", trace: null, stock: [] });
    try {
      const params = new URLSearchParams({
        query: query.trim(),
        pageSize: "50",
      });
      if (banner !== "ALL") params.set("bannerCode", banner);
      const response = await fetch(`/api/hermes/catalog?${params}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "No fue posible consultar el catálogo.");
      const nextItems = json.items ?? [];
      setCatalog({
        items: nextItems,
        error: nextItems.length ? "" : "Sin resultados. Prueba otro banner o “Todos los banners”.",
      });
    } catch (value) {
      setCatalog({
        error: value instanceof Error ? value.message : "Error de búsqueda.",
        items: [],
      });
    } finally {
      setLoading(false);
    }
  }

  async function openTrace(item: CatalogItem) {
    setLoading(true);
    setStockModalOpen(false);
    setCatalog({ error: "", stock: [], trace: null });
    try {
      const response = await fetch(
        `/api/hermes/catalog/${encodeURIComponent(item.parentCode)}?bannerCode=${encodeURIComponent(item.bannerCode)}`,
        { cache: "no-store" },
      );
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "Error de trazabilidad.");
      setCatalog({
        trace: {
          ...json,
          stockDispatches: [],
          stockSentSuccessfully: null,
          stockSendsPending: true,
        },
      });
      setLoading(false);

      const variants = (json.variants ?? []) as Array<{ sku: string; ean: string | null }>;
      const eans = variants.map((variant) => variant.ean).filter(Boolean) as string[];
      const skus = variants.map((variant) => variant.sku).filter(Boolean);

      // Stock SAT/Dynamics y Stock→MODDO en paralelo (no bloquean el detalle principal).
      void (async () => {
        if (!eans.length && !skus.length) {
          setCatalog((prev) =>
            prev.trace?.parentCode === item.parentCode
              ? {
                  ...prev,
                  trace: {
                    ...prev.trace!,
                    stockDispatches: [],
                    stockSentSuccessfully: false,
                    stockSendsPending: false,
                  },
                }
              : prev,
          );
          return;
        }

        const stockParams = new URLSearchParams({ bannerCode: item.bannerCode });
        for (const ean of eans) stockParams.append("ean", ean);
        for (const sku of skus) stockParams.append("sku", sku);
        const sendParams = new URLSearchParams({ bannerCode: item.bannerCode, days: "7" });
        for (const ean of eans) sendParams.append("ean", ean);

        const [stockRes, sendRes] = await Promise.all([
          fetch(`/api/hermes/catalog/stock?${stockParams}`, { cache: "no-store" }),
          fetch(`/api/hermes/catalog/stock-sends?${sendParams}`, { cache: "no-store" }),
        ]);
        const stockJson = await stockRes.json().catch(() => ({}));
        const sendJson = await sendRes.json().catch(() => ({}));

        setCatalog((prev) => {
          if (prev.trace?.parentCode !== item.parentCode || prev.trace?.bannerCode !== item.bannerCode) {
            return prev;
          }
          return {
            ...prev,
            stock: stockRes.ok ? (stockJson.items ?? []) : prev.stock,
            trace: {
              ...prev.trace,
              stockDispatches: sendRes.ok ? (sendJson.items ?? []) : [],
              stockSentSuccessfully: sendRes.ok ? Boolean(sendJson.stockSentSuccessfully) : false,
              stockSendsPending: false,
            },
          };
        });
      })();
    } catch (value) {
      setCatalog({ error: value instanceof Error ? value.message : "Error de trazabilidad." });
      setLoading(false);
    }
  }

  async function openProductPayload(dispatch: {
    runId: string;
    queueItemId: string;
    integrationType: string;
    requestJson: unknown;
    responseJson: unknown;
  }) {
    setPayloadModal({
      title: `Producto → MODDO · ${dispatch.integrationType}`,
      subtitle: String(dispatch.queueItemId),
      value: {
        request: dispatch.requestJson,
        response: dispatch.responseJson,
      },
      loading: true,
    });
    try {
      const response = await fetch(
        `/api/hermes/runs/${dispatch.runId}/payloads?queueItemId=${encodeURIComponent(String(dispatch.queueItemId))}`,
        { cache: "no-store" },
      );
      const json = await response.json();
      if (response.ok) {
        setPayloadModal({
          title: `Producto → MODDO · ${dispatch.integrationType}`,
          subtitle: String(dispatch.queueItemId),
          value: json,
          loading: false,
        });
      } else {
        setPayloadModal({
          title: `Producto → MODDO · ${dispatch.integrationType}`,
          subtitle: String(dispatch.queueItemId),
          value: {
            request: dispatch.requestJson,
            response: dispatch.responseJson,
            note: json.error || "No se pudo cargar el payload completo; se muestra la vista previa.",
          },
          loading: false,
        });
      }
    } catch {
      setPayloadModal({
        title: `Producto → MODDO · ${dispatch.integrationType}`,
        subtitle: String(dispatch.queueItemId),
        value: {
          request: dispatch.requestJson,
          response: dispatch.responseJson,
          note: "No se pudo cargar el payload completo; se muestra la vista previa.",
        },
        loading: false,
      });
    }
  }

  return (
    <div className="space-y-5 text-zinc-900">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">Catálogo canónico</p>
        <h2 className="mt-1 text-2xl font-black text-zinc-950">Buscar producto y comprobar envío</h2>
        <p className="mt-1 text-sm text-zinc-600">
          Busca por parent code, SKU, EAN, nombre o marca. La búsqueda se conserva al cambiar de pestaña.
        </p>
      </div>

      <form
        onSubmit={search}
        className="flex flex-col gap-3 rounded-2xl border border-zinc-300 bg-zinc-50 p-4 shadow-sm sm:flex-row sm:items-end"
      >
        <label className="block text-xs font-bold uppercase tracking-wide text-zinc-600 sm:w-48">
          Banner
          <select
            value={banner}
            onChange={(e) => setCatalog({ banner: e.target.value })}
            className={`mt-1 ${fieldClass}`}
          >
            <option value="ALL">Todos los banners</option>
            <option value="THELINE">THELINE</option>
            <option value="HIT">HIT</option>
            <option value="COMERCIALIZADORA">COMERCIALIZADORA</option>
            <option value="ANDPAC">ANDPAC</option>
          </select>
        </label>
        <label className="relative block min-w-0 flex-1 text-xs font-bold uppercase tracking-wide text-zinc-600">
          Buscar
          <span className="relative mt-1 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setCatalog({ query: e.target.value })}
              placeholder="Parent code, SKU, EAN, nombre o marca"
              className={`${fieldClass} pl-10`}
            />
          </span>
        </label>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-[42px] items-center justify-center rounded-xl bg-zinc-950 px-5 text-sm font-bold text-white disabled:opacity-50"
        >
          {loading ? "Consultando…" : "Buscar"}
        </button>
      </form>

      {error && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950">
          {error}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-start">
        <section className="flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-zinc-300 bg-white shadow-sm">
          <div className="shrink-0 border-b border-zinc-200 bg-zinc-100 px-4 py-3 text-sm font-bold text-zinc-800">
            Resultados ({items.length})
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-zinc-200">
            {items.map((item) => (
              <button
                key={`${item.bannerCode}-${item.parentCode}`}
                type="button"
                onClick={() => openTrace(item)}
                className={`flex w-full items-center justify-between gap-4 p-4 text-left hover:bg-zinc-50 ${
                  trace?.parentCode === item.parentCode && trace?.bannerCode === item.bannerCode
                    ? "bg-zinc-50"
                    : ""
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-zinc-950">{item.parentCode}</p>
                  <p className="truncate text-sm text-zinc-600">
                    {item.name} · {item.brand}
                  </p>
                  <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                    {item.bannerCode}
                  </p>
                </div>
                <div className="shrink-0 text-right text-xs text-zinc-600">
                  <p>{item.variantCount} SKU</p>
                  <p className={item.imageCount ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>
                    {item.imageCount} imágenes
                  </p>
                </div>
              </button>
            ))}
            {!items.length && !loading && (
              <p className="p-8 text-center text-sm text-zinc-600">
                Sin resultados visibles. Pulsa Buscar con “Todos los banners”.
              </p>
            )}
          </div>
        </section>

        <section className="max-h-[70vh] min-w-0 overflow-y-auto rounded-2xl border border-zinc-300 bg-white p-5 shadow-sm">
          {trace ? (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-black text-zinc-950">{trace.parentCode}</p>
                  <p className="text-sm text-zinc-600">{trace.name}</p>
                  <p className="mt-1 text-xs font-bold uppercase text-emerald-700">{trace.bannerCode}</p>
                </div>
                <div className="flex max-w-[16rem] flex-col items-end gap-2 text-right">
                  <span
                    title="Envío de catálogo/producto (IntegrationType Product) a MODDO."
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${
                      trace.sentSuccessfully
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-rose-50 text-rose-800"
                    }`}
                  >
                    {trace.sentSuccessfully ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                    {trace.sentSuccessfully ? "Producto → MODDO OK" : "Producto → MODDO pendiente"}
                  </span>
                  <span
                    title="Envío de stock INCREMENTAL (IntegrationType Stock) a MODDO por EAN, últimos 7 días."
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${
                      trace.stockSendsPending
                        ? "bg-zinc-100 text-zinc-600"
                        : trace.stockSentSuccessfully
                          ? "bg-emerald-50 text-emerald-800"
                          : "bg-rose-50 text-rose-800"
                    }`}
                  >
                    {trace.stockSendsPending ? (
                      "Stock → MODDO…"
                    ) : trace.stockSentSuccessfully ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        Stock → MODDO OK
                      </>
                    ) : (
                      <>
                        <XCircle className="h-4 w-4" />
                        Stock → MODDO pendiente
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-500">Variantes</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {trace.variants.map((variant) => (
                    <span
                      key={variant.sku}
                      className="rounded-lg bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-800"
                    >
                      {variant.sku} · {variant.ean || "sin EAN"}
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-500">
                  Stock SAT / Dynamics / HermesDb
                </h3>
                {stock.length === 0 && !hermesSupplies.length ? (
                  <p className="mt-2 text-sm text-zinc-600">
                    Sin filas de stock en Gestion ni envíos INCREMENTAL en HermesDb para estos EAN/SKU.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStockModalOpen(true)}
                    className="mt-2 w-full rounded-xl border border-zinc-300 bg-zinc-50 p-4 text-left hover:border-zinc-500 hover:bg-white"
                  >
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div>
                        <p className="text-sm font-black text-zinc-950">
                          {stockSummary.rows} filas · {stockSummary.stores} tiendas
                        </p>
                        <p className="mt-1 text-xs font-semibold text-zinc-700">
                          Entidades:{" "}
                          {stockSummary.entities.length
                            ? stockSummary.entities.join(" · ")
                            : "—"}
                        </p>
                        <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                          Abrir contraste en popup (SAT / Dynamics / HermesDb)
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                        <span
                          className={`rounded-lg px-2.5 py-1 ${
                            stockSummary.diffs
                              ? "bg-rose-50 text-rose-800"
                              : "bg-emerald-50 text-emerald-800"
                          }`}
                        >
                          {stockSummary.diffs} diff SAT/Dyn
                        </span>
                        <span className="rounded-lg bg-sky-50 px-2.5 py-1 text-sky-900">
                          {stockSummary.hermesEans} EAN en Hermes
                        </span>
                      </div>
                    </div>
                  </button>
                )}
              </div>

              <div>
                {trace.images.length ? (
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {trace.images.map((url) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate rounded-lg border border-zinc-300 p-2 text-xs text-zinc-700 hover:border-zinc-600"
                      >
                        {url}
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 flex items-center gap-2 text-sm text-amber-800">
                    <ImageOff className="h-4 w-4" />
                    No hay imágenes canónicas.
                  </p>
                )}
              </div>

              <div>
                <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-zinc-500">
                  <Send className="h-4 w-4" />
                  Stock → MODDO (INCREMENTAL, últimos 7 días)
                </h3>
                {trace.stockSendsPending ? (
                  <p className="text-sm text-zinc-600">Consultando envíos de stock…</p>
                ) : (trace.stockDispatches ?? []).length === 0 ? (
                  <p className="text-sm text-zinc-600">
                    No hay payloads Stock INCREMENTAL con estos EAN en 7 días. Puede haberse enviado solo en un TOTAL
                    (no se escanea aquí para no colgar la pantalla).
                  </p>
                ) : (
                  (trace.stockDispatches ?? []).map((dispatch) => {
                    const keys =
                      dispatch.entityKeys && typeof dispatch.entityKeys === "object"
                        ? (dispatch.entityKeys as Record<string, unknown>)
                        : null;
                    const when = dispatch.enqueuedAtUtc
                      ? new Date(dispatch.enqueuedAtUtc).toLocaleString("es-CL")
                      : "—";
                    return (
                      <details key={dispatch.queueItemId} className="mb-2 rounded-xl border border-zinc-300 p-3">
                        <summary className="cursor-pointer text-sm font-bold text-zinc-900">
                          {dispatch.successful ? "OK" : "Fallido"} · HTTP {dispatch.statusCode ?? "—"} ·{" "}
                          {keys?.mode ? String(keys.mode) : "Stock"} · tienda{" "}
                          {keys?.warehouse ? String(keys.warehouse) : "—"} · {when}
                        </summary>
                        <div className="mt-3 space-y-2">
                          <div className="flex flex-wrap gap-2">
                            {dispatch.matchedSupplies.map((supply) => (
                              <span
                                key={`${supply.ean}-${supply.idTienda}`}
                                className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-900"
                              >
                                EAN {supply.ean} · stock {supply.stock} · tienda {supply.idTienda}
                              </span>
                            ))}
                          </div>
                          {dispatch.responsePreview && (
                            <p className="rounded-lg bg-zinc-50 p-2 text-xs text-zinc-600">{dispatch.responsePreview}</p>
                          )}
                        </div>
                      </details>
                    );
                  })
                )}
              </div>

              <div>
                <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-zinc-500">
                  <Send className="h-4 w-4" />
                  Payloads de producto → MODDO
                </h3>
                {trace.dispatches.length === 0 && (
                  <p className="text-sm text-zinc-600">
                    No hay dispatches de tipo Product con este parent code en EntityKeysJson.
                  </p>
                )}
                {trace.dispatches.map((dispatch) => (
                  <button
                    key={dispatch.queueItemId}
                    type="button"
                    onClick={() => openProductPayload(dispatch)}
                    className="mb-2 flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-300 bg-zinc-50 p-3 text-left hover:border-zinc-500 hover:bg-white"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-zinc-900">
                        {dispatch.integrationType} · {dispatch.queueStatus} · HTTP{" "}
                        {dispatch.responseStatusCode ?? "—"}
                        {dispatch.successful ? " · OK" : ""}
                      </p>
                      <p className="mt-1 truncate text-xs font-medium text-zinc-600">
                        {String(dispatch.queueItemId)}
                      </p>
                      <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                        Ver request/response en popup
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex min-h-64 items-center justify-center text-center text-sm text-zinc-600">
              Selecciona un producto para ver variantes, imágenes y payloads.
            </div>
          )}
        </section>
      </div>

      {payloadModal && (
        <JsonModal
          title={payloadModal.title}
          subtitle={payloadModal.subtitle}
          value={payloadModal.value}
          loading={payloadModal.loading}
          onClose={() => setPayloadModal(null)}
        />
      )}
      {stockModalOpen && (
        <StockCompareModal
          title={`Stock · ${trace?.parentCode ?? ""}`}
          subtitle={`${trace?.bannerCode ?? ""} · ${trace?.name ?? ""}`}
          rows={stock}
          hermesSupplies={hermesSupplies}
          onClose={() => setStockModalOpen(false)}
        />
      )}
    </div>
  );
}
