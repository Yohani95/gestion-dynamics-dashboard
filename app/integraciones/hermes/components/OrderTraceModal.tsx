"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import type { OrderTrace, StockSnapshot, TraceStockDisplay, TraceSource } from "@/lib/hermes/traceTypes";
import { TRACE_SUMMARY_HEADERS } from "@/lib/hermes/traceTypes";
import { shipmentTicketLabel, traceStockDisplays } from "@/lib/hermes/traceModel";

function date(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("es-CL", { timeZone: "America/Santiago", hour12: false }) : "Sin registro";
}
function Snapshot({ value }: { value: StockSnapshot }) {
  if (!value.event) return <span className={`text-xs ${value.status === "unavailable" ? "text-rose-700" : "text-zinc-500"}`}>{value.message || "Sin registro previo"}</span>;
  return <span className="text-sm font-bold tabular-nums text-zinc-950">{value.event.unlimited ? "Ilimitado" : value.event.stock ?? "Sin cantidad"}</span>;
}

function StockEvidence({ value }: { value: TraceStockDisplay }) {
  return <div title={value.detail}><span className="text-sm font-bold tabular-nums text-zinc-950">{value.value ?? "—"}</span><p className="mt-1 text-[11px] text-zinc-600">{value.label}</p>{value.at ? <p className="mt-1 text-[10px] text-zinc-500">{date(value.at)}</p> : null}</div>;
}

function CompactDate({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="text-zinc-500">Sin registro</span>;
  const instant = new Date(value);
  return <time dateTime={value} title={date(value)} className="block whitespace-nowrap tabular-nums"><span className="block">{instant.toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}</span><span className="block text-zinc-500">{instant.toLocaleTimeString("es-CL", { timeZone: "America/Santiago", hour12: false })}</span></time>;
}

export default function OrderTraceModal({ orderId, banner, onClose }: { orderId: string; banner: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<OrderTrace | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [moddo, setModdo] = useState("");
  const [vtex, setVtex] = useState("");
  const [movementSource, setMovementSource] = useState<TraceSource | "ALL">("ALL");
  const [query, setQuery] = useState({ moddo: "", vtex: "", revision: 0 });
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError(""); setData(null);
      try {
        const params = new URLSearchParams({ banner });
        if (query.moddo) params.set("moddoWarehouse", query.moddo);
        if (query.vtex) params.set("vtexWarehouse", query.vtex);
        const response = await fetch(`/api/hermes/orders/${encodeURIComponent(orderId)}/trace?${params}`, { cache: "no-store", signal: controller.signal });
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "No se pudo consultar la trazabilidad.");
        if (!controller.signal.aborted) setData(json as OrderTrace);
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Error de consulta."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load(); return () => controller.abort();
  }, [orderId, banner, query]);
  async function exportExcel() {
    if (!data) return;
    setExporting(true);
    try { const { downloadOrderTrace } = await import("@/lib/hermes/exportOrderTrace"); await downloadOrderTrace(data); }
    catch { setError("No se pudo generar el Excel. Puedes volver a intentarlo."); }
    finally { setExporting(false); }
  }
  return (
    <dialog ref={dialog} onCancel={onClose} aria-labelledby="trace-title" className="m-auto max-h-[92dvh] w-[96vw] max-w-7xl overflow-y-auto rounded-2xl border border-zinc-300 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-zinc-950/60" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-zinc-200 bg-zinc-950 px-4 py-3 text-white">
        <div><p className="text-xs font-bold uppercase tracking-widest text-zinc-400">{banner} · {orderId}</p><h2 id="trace-title" className="mt-1 text-xl font-bold">Trazabilidad de stock</h2><p className="mt-1 text-xs text-zinc-300">Último registro anterior a la compra · Horas de Chile</p></div>
        <button type="button" autoFocus onClick={onClose} aria-label="Cerrar trazabilidad" className="rounded-lg border border-zinc-600 p-2 hover:bg-zinc-800"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-3 p-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); setQuery(q => ({ moddo: moddo.trim(), vtex: vtex.trim(), revision: q.revision + 1 })); }}>
          <label className="text-xs font-semibold text-zinc-600">Bodega MODDO<input value={moddo} onChange={e => setModdo(e.target.value)} placeholder="Automática (ej. 49)" maxLength={100} className="mt-1 block w-48 rounded-lg border border-zinc-300 p-2 text-sm text-zinc-950" /></label>
          <label className="text-xs font-semibold text-zinc-600">Bodega VTEX<input value={vtex} onChange={e => setVtex(e.target.value)} placeholder="Automática (ej. 1_1)" maxLength={100} className="mt-1 block w-48 rounded-lg border border-zinc-300 p-2 text-sm text-zinc-950" /></label>
          <button type="submit" disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg bg-zinc-950 px-4 text-sm font-bold text-white disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{loading ? "Consultando fuentes…" : "Consultar historial"}</button>
          <button type="button" disabled={!data || exporting || loading} onClick={exportExcel} className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-300 px-4 text-sm font-bold disabled:opacity-50"><Download className="h-4 w-4" />{exporting ? "Generando…" : "Descargar Excel"}</button>
        </form>
        <p className="text-xs text-zinc-500">Para investigar una bodega anterior a una reasignación, indica su código. La selección automática utiliza la bodega de las líneas MODDO.</p>
        {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
        {loading ? <p role="status" className="py-10 text-center text-sm text-zinc-600">Consultando kardex, historial VTEX y registros de integración…</p> : null}
        {data ? <>
          <dl className="grid gap-3 border-y border-zinc-200 py-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {[["Compra de referencia", `${date(data.referenceAt)} (${data.referenceSource || "sin fuente"})`], ["Pedidos", `ERP ${data.erpOrderId || "—"} / MODDO ${data.moddoOrderId || "—"} / VTEX ${data.vtexOrderId || "—"}`], ["Registro de boleta", `${data.invoice.number || "Sin boleta"} · ${date(data.invoice.registeredAt)}`], ["Ticket / guía", data.eit.ticket || data.delivery.guides.length ? `${shipmentTicketLabel(data.eit, data.delivery.guides)}${data.eit.state ? ` · ${data.eit.state}` : ""}` : data.eit.message || "Sin ticket ni guía registrados"]].map(([label, value]) => <div key={label}><dt className="text-xs font-semibold text-zinc-500">{label}</dt><dd className="mt-1 break-words font-semibold text-zinc-950">{value}</dd></div>)}
          </dl>
          {data.delivery.destinationStore ? <p className="text-xs text-zinc-600">Destino / retiro: <span className="font-semibold">{data.delivery.destinationStore}</span>. La tienda de preparación se indica por producto.</p> : null}
          {data.warnings.length ? <ul role="status" className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">{data.warnings.map(w => <li key={w}>{w}</li>)}</ul> : null}
          <p className="text-xs text-zinc-600">Stock EIT / MODDO: último corte disponible de EIT en ENEA; si falta, MODDO como referencia estimada. Stock Hermes: último envío guardado, con MODDO como respaldo si falta. Enviado confirma recepción HTTP, no publicación final. VTEX no incluye las reservas históricas.</p>
          <div className="max-h-96 overflow-auto rounded-lg border border-emerald-200"><table className="w-full min-w-[900px] table-fixed text-left text-xs"><caption className="sr-only">Resumen de trazabilidad por producto. La descarga contiene las mismas nueve columnas.</caption><colgroup><col className="w-[19%]" /><col className="w-[9%]" /><col className="w-[9%]" /><col className="w-[8%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[11%]" /></colgroup><thead className="sticky top-0 text-[11px] leading-snug text-zinc-900"><tr>{TRACE_SUMMARY_HEADERS.map((h, i) => <th key={h} scope="col" className={`px-2 py-2 ${i === 0 ? "bg-yellow-100" : "bg-emerald-100"}`}>{h}</th>)}</tr></thead><tbody className="divide-y divide-emerald-200 bg-emerald-50 [&_td]:px-2 [&_td]:py-2 [&_td]:align-top">
            {data.lines.map((line, i) => { const stocks = traceStockDisplays(line); return <tr key={`${line.ean}-${line.sku}-${i}`}>
              <th scope="row" className="break-words bg-yellow-50 px-2 py-2 align-top font-normal"><p className="font-bold text-zinc-950">{line.sku}</p><p className="mt-1 text-[11px] text-zinc-500">{line.ean || "Sin EAN"} · Cant. {line.quantity}</p>{line.preparationStore ? <p className="mt-1 text-[11px] text-zinc-600">Preparación: {line.preparationStore}</p> : null}<p className="text-[11px] text-zinc-600">MODDO {line.moddoWarehouse || "—"} / VTEX {line.vtexWarehouse || "—"}</p>{line.vtexRef && line.vtexRef !== line.sku ? <p className="text-[11px] text-amber-800">VTEX: {line.vtexRef}</p> : null}</th>
              <td><StockEvidence value={stocks.upstream} /></td>
              <td><StockEvidence value={stocks.hermes} /></td>
              <td><Snapshot value={line.vtex} /></td>
              <td><CompactDate value={line.vtex.event?.at} /></td>
              <td><CompactDate value={stocks.hermes.at} /></td>
              <td><CompactDate value={data.invoice.registeredAt} /></td>
              <td><CompactDate value={data.eit.sentAt} /></td>
              <td title={data.eit.message || undefined} className="break-words font-semibold">{shipmentTicketLabel(data.eit, data.delivery.guides)}</td>
            </tr>; })}
          </tbody></table></div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3">
            <h3 className="text-sm font-bold">Kardex de movimientos</h3>
            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
              Mostrar kardex
              <select value={movementSource} onChange={event => setMovementSource(event.target.value as TraceSource | "ALL")} className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2">
                <option value="ALL">Ambos · MODDO y VTEX</option>
                <option value="MODDO">Solo MODDO</option>
                <option value="VTEX">Solo VTEX</option>
              </select>
            </label>
          </div>
          {data.lines.map((line, index) => {
            const movements = movementSource === "ALL" ? line.events : line.events.filter(event => event.source === movementSource);
            return <details key={`${line.sku}-${index}`} className="rounded-xl border border-zinc-200">
              <summary className="cursor-pointer px-4 py-3 text-sm font-bold">Movimientos · {line.sku} <span className="font-normal text-zinc-500">({movements.length}{movementSource === "ALL" ? "" : ` · ${movementSource}`})</span></summary>
              <div className="max-h-80 overflow-auto border-t border-zinc-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-zinc-100"><tr>{["Fecha Chile", "Fuente", "Bodega", "Stock", "Movimiento", "Respecto a compra"].map(h => <th key={h} scope="col" className="px-4 py-2">{h}</th>)}</tr></thead>
                  <tbody>
                    {movements.map((event, i) => <tr key={`${event.source}-${event.at}-${i}`} className="border-t border-zinc-100"><td className="whitespace-nowrap px-4 py-2">{date(event.at)}</td><td className="px-4 py-2 font-bold">{event.source}</td><td className="px-4 py-2">{event.warehouse}</td><td className="px-4 py-2">{event.unlimited ? "Ilimitado" : event.stock ?? "Sin cantidad"}</td><td className="px-4 py-2">{event.kind}</td><td className="px-4 py-2">{data.referenceAt ? Date.parse(event.at) <= Date.parse(data.referenceAt) ? "Anterior" : "Posterior" : "Sin referencia"}</td></tr>)}
                    {!movements.length ? <tr><td colSpan={6} className="px-4 py-4 text-zinc-500">{movementSource === "ALL" ? "Sin movimientos disponibles para este producto." : `Sin movimientos ${movementSource} disponibles para este producto.`}</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </details>;
          })}
        </> : null}
      </div>
    </dialog>
  );
}
