"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Clock3, RefreshCw, X, WifiOff } from "lucide-react";
import JsonViewer from "../components/JsonViewer";
import type { OrderStage, OrderStageStatus, ReconciliationResponse, ReconciledOrder } from "@/lib/hermes/types";

const stages: Array<[OrderStage, string]> = [["vtex", "VTEX"], ["hermes", "HERMES"], ["sat", "SAT"], ["dynamics", "Dynamics"], ["fulfillment", "EIT / tienda"]];
const statusUi: Record<OrderStageStatus, { label: string; className: string; icon: typeof Check }> = {
  present: { label: "Presente", className: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", icon: Check },
  missing: { label: "Faltante", className: "bg-rose-50 text-rose-700 ring-rose-600/20", icon: X },
  pending: { label: "En gracia", className: "bg-amber-50 text-amber-700 ring-amber-600/20", icon: Clock3 },
  not_applicable: { label: "No aplica", className: "bg-zinc-100 text-zinc-500 ring-zinc-500/20", icon: X },
  unavailable: { label: "Sin conexión", className: "bg-violet-50 text-violet-700 ring-violet-600/20", icon: WifiOff },
};

function dateDaysAgo(days: number) { const date = new Date(); date.setDate(date.getDate() - days); return date.toISOString().slice(0, 10); }

function StageBadge({ status }: { status: OrderStageStatus }) { const ui = statusUi[status]; const Icon = ui.icon; return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold ring-1 ring-inset ${ui.className}`}><Icon className="h-3 w-3" />{ui.label}</span>; }

function OrderDetail({ item }: { item: ReconciledOrder }) {
  const available = stages.filter(([key]) => item.sources[key]);
  const [tab, setTab] = useState<OrderStage>(available[0]?.[0] ?? "vtex");
  return <div className="border-t border-zinc-200 bg-zinc-50/70 p-4 sm:p-6">
    <div className="mb-3 flex flex-wrap gap-2">{available.map(([key, label]) => <button key={key} onClick={() => setTab(key)} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${tab === key ? "bg-zinc-950 text-white" : "bg-white text-zinc-600 ring-1 ring-zinc-200"}`}>{label}</button>)}</div>
    <JsonViewer value={item.sources[tab]?.rawJson} />
  </div>;
}

export default function OrdersPage() {
  const [from, setFrom] = useState(dateDaysAgo(6)); const [to, setTo] = useState(dateDaysAgo(0));
  const [banner, setBanner] = useState("THELINE"); const [difference, setDifference] = useState("all");
  const [data, setData] = useState<ReconciliationResponse | null>(null); const [loading, setLoading] = useState(false);
  const [error, setError] = useState(""); const [expanded, setExpanded] = useState<string | null>(null);
  async function load() { setLoading(true); setError(""); try { const response = await fetch(`/api/hermes/orders/reconciliation?from=${from}&to=${to}&banner=${banner}`, { cache: "no-store" }); const json = await response.json(); if (!response.ok) throw new Error(json.error || "No fue posible consultar."); setData(json); } catch (value) { setError(value instanceof Error ? value.message : "Error de consulta."); } finally { setLoading(false); } }
  const orders = useMemo(() => data?.orders.filter((item) => difference === "all" || item.differences.includes(difference as never)) ?? [], [data, difference]);
  return <div className="space-y-5">
    <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">Conciliación diaria</p><h2 className="mt-1 text-2xl font-black text-zinc-950">Pedidos por etapa</h2></div>
    <section className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm md:grid-cols-5">
      <label className="text-xs font-bold text-zinc-500">Desde<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900" /></label>
      <label className="text-xs font-bold text-zinc-500">Hasta<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900" /></label>
      <label className="text-xs font-bold text-zinc-500">Banner<select value={banner} onChange={(e) => setBanner(e.target.value)} className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"><option>THELINE</option><option>TECNOBUY</option><option>SALTY</option><option>ANDPAC</option></select></label>
      <label className="text-xs font-bold text-zinc-500">Diferencia<select value={difference} onChange={(e) => setDifference(e.target.value)} className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"><option value="all">Todas</option><option value="missing_stage">Etapa faltante</option><option value="amount">Monto</option><option value="line">Producto/cantidad</option><option value="destination">Destino</option></select></label>
      <button onClick={load} disabled={loading} className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 text-sm font-bold text-white disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{loading ? "Consultando" : "Volver a consultar"}</button>
    </section>
    {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>}
    {data && <><div className="grid grid-cols-2 gap-3 lg:grid-cols-6">{[...stages.map(([key, label]) => [label, data.totals[key]] as const), ["Diferencias", data.totals.differences] as const].map(([label, value]) => <div key={label} className="rounded-2xl border border-zinc-200 bg-white p-4"><p className="text-xs font-bold uppercase tracking-wide text-zinc-400">{label}</p><p className="mt-2 text-3xl font-black tabular-nums text-zinc-950">{value}</p></div>)}</div>
    {data.warnings.length > 0 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" />Fuentes parciales</div><ul className="mt-2 list-disc pl-5">{data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div>}
    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-zinc-950 text-xs uppercase tracking-wide text-zinc-400"><tr><th className="px-4 py-3 text-white">Pedido</th><th className="px-4 py-3">Creación</th>{stages.map(([, label]) => <th key={label} className="px-3 py-3">{label}</th>)}<th className="px-4 py-3">Diferencias</th></tr></thead><tbody className="divide-y divide-zinc-100">{orders.map((item) => <FragmentRow key={`${item.order.bannerCode}-${item.order.orderId}`} item={item} open={expanded === item.order.orderId} toggle={() => setExpanded(expanded === item.order.orderId ? null : item.order.orderId)} />)}</tbody></table></div>{orders.length === 0 && <p className="p-8 text-center text-sm text-zinc-500">{data.orders.length ? "No hay pedidos con ese filtro." : "VTEX no devolvió pedidos para la cohorte."}</p>}</div></>}</div>;
}

function FragmentRow({ item, open, toggle }: { item: ReconciledOrder; open: boolean; toggle: () => void }) {
  return <><tr className="cursor-pointer hover:bg-zinc-50" onClick={toggle}><td className="px-4 py-4"><div className="flex items-center gap-2 font-bold text-zinc-950">{item.order.orderId}<ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} /></div><span className="text-xs text-zinc-400">{item.order.bannerCode}</span></td><td className="whitespace-nowrap px-4 py-4 text-zinc-600">{new Date(item.order.createdAt).toLocaleString("es-CL")}</td>{stages.map(([key]) => <td key={key} className="px-3 py-4"><StageBadge status={item.stages[key]} /></td>)}<td className="px-4 py-4 text-xs font-semibold text-rose-700">{item.differences.length ? item.differences.join(", ") : "—"}</td></tr>{open && <tr><td colSpan={8}><OrderDetail item={item} /></td></tr>}</>;
}
