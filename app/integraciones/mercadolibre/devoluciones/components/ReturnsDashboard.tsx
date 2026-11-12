"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Filter, PackageOpen, Search, Truck } from "lucide-react";
import type { MeliReturnListResult, MeliReturnRecord } from "@/lib/meli/types";
import ConnectionPanel from "./ConnectionPanel";
import ReturnDetail from "./ReturnDetail";
import StatusBadge from "./StatusBadge";
import { useMeliAccount } from "./MeliAccountContext";

const EMPTY: MeliReturnListResult = { items: [], page: 1, pageSize: 25, total: 0, totalPages: 1 };
const statuses = ["Anunciada", "En transito", "Entregada", "Sin tracking", "Con informacion incompleta", "Cancelada/expirada"];

function shortDate(value: string | null) {
  return value ? new Intl.DateTimeFormat("es-CL", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value)) : "—";
}

export default function ReturnsDashboard() {
  const { appKey } = useMeliAccount();
  const [data, setData] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MeliReturnRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const params = new URLSearchParams({ appKey, page: String(page), pageSize: "25" });
    if (appliedSearch) params.set("search", appliedSearch);
    if (status) params.set("status", status);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    try {
      const response = await fetch(`/api/meli/returns?${params}`, { cache: "no-store" });
      const payload = await response.json() as MeliReturnListResult & { error?: string };
      if (!response.ok) throw new Error(payload.error || "No fue posible cargar las devoluciones.");
      setData(payload);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Error inesperado.");
    } finally { setLoading(false); }
  }, [appKey, appliedSearch, from, page, status, to]);

  useEffect(() => {
    setSearch(""); setAppliedSearch(""); setStatus(""); setFrom(""); setTo(""); setPage(1); setSelected(null); setData(EMPTY);
  }, [appKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function submit(event: FormEvent) {
    event.preventDefault(); setPage(1); setAppliedSearch(search.trim());
  }

  const firstVisible = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const lastVisible = Math.min(data.page * data.pageSize, data.total);

  return (
    <div className="space-y-5">
      <header className="relative overflow-hidden rounded-[2rem] bg-zinc-950 p-6 text-white shadow-xl sm:p-8">
        <div className="absolute -right-12 -top-16 h-48 w-48 rounded-full bg-[#ffe600] opacity-90 blur-[1px]" />
        <div className="absolute right-24 top-16 h-28 w-28 rounded-full border-[18px] border-white/5" />
        <div className="relative max-w-2xl"><p className="text-xs font-black uppercase tracking-[0.25em] text-[#ffe600]">Postventa · Solo lectura</p><h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">Todo lo que viene de vuelta, antes de abrir la caja.</h2><p className="mt-3 text-sm leading-6 text-zinc-300">Consulta tracking, producto, SKU, variación y cantidad esperada sin acceder a la cuenta de Mercado Libre.</p></div>
      </header>

      <ConnectionPanel />

      <section className="overflow-hidden rounded-3xl border border-zinc-300 bg-white shadow-sm">
        <form onSubmit={submit} className="grid items-end gap-3 border-b border-zinc-300 bg-zinc-100 p-4 sm:grid-cols-2 lg:grid-cols-[1.7fr_1fr_1fr_1fr_auto]">
          <label className="sm:col-span-2 lg:col-span-1"><span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.18em] text-zinc-700">Buscar devolución</span><span className="relative block"><Search className="absolute left-3 top-3 h-4 w-4 text-zinc-600" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tracking, Return, Claim, Order o SKU" className="h-10 w-full rounded-xl border border-zinc-400 bg-white pl-10 pr-3 text-sm font-semibold text-zinc-950 placeholder:text-zinc-500 outline-none transition focus:border-zinc-950 focus:ring-4 focus:ring-[#ffe600]/40" /></span></label>
          <label><span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.18em] text-zinc-700">Estado</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="h-10 w-full rounded-xl border border-zinc-400 bg-white px-3 text-sm font-semibold text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-4 focus:ring-[#ffe600]/40"><option value="">Todos los estados</option>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label><span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.18em] text-zinc-700">Desde</span><input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className="h-10 w-full rounded-xl border border-zinc-400 bg-white px-3 text-sm font-semibold text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-4 focus:ring-[#ffe600]/40" /></label>
          <label><span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.18em] text-zinc-700">Hasta</span><input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className="h-10 w-full rounded-xl border border-zinc-400 bg-white px-3 text-sm font-semibold text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-4 focus:ring-[#ffe600]/40" /></label>
          <button type="submit" className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-5 text-sm font-black text-white shadow-sm transition hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#ffe600]/60"><Filter className="h-4 w-4" />Filtrar</button>
        </form>

        <div className="flex items-center justify-between px-5 py-4"><div><p className="text-xs font-black uppercase tracking-widest text-zinc-400">Devoluciones encontradas</p><p className="text-2xl font-black text-zinc-950">{data.total.toLocaleString("es-CL")}</p></div><Truck className="h-7 w-7 text-zinc-200" /></div>

        {error ? <div className="m-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div> : null}
        <div className="overflow-x-auto">
          <table className="min-w-[1050px] w-full border-collapse text-left text-sm">
            <thead><tr className="border-y border-zinc-100 bg-zinc-50/80 text-[10px] font-black uppercase tracking-widest text-zinc-400"><th className="px-5 py-3">Devolución</th><th className="px-4 py-3">Tracking</th><th className="px-4 py-3">Producto / SKU</th><th className="px-4 py-3">Estado</th><th className="px-4 py-3">Actualización</th><th className="px-5 py-3 text-right">Detalle</th></tr></thead>
            <tbody className="divide-y divide-zinc-100">
              {loading ? Array.from({ length: 5 }).map((_, index) => <tr key={index} className="animate-pulse"><td colSpan={6} className="px-5 py-4"><div className="h-12 rounded-xl bg-zinc-100" /></td></tr>) : data.items.map((item) => {
                const product = item.items[0];
                return <tr key={item.id} className="transition hover:bg-amber-50/40"><td className="px-5 py-4"><p className="font-bold text-zinc-950">{item.returnId}</p><p className="mt-1 text-xs text-zinc-400">Claim {item.claimId}</p></td><td className="px-4 py-4"><p className="font-mono text-xs font-bold text-zinc-800">{item.tracking || "Sin tracking"}</p><p className="mt-1 text-xs text-zinc-400">Shipment {item.shipmentId || "—"}</p></td><td className="max-w-xs px-4 py-4"><p className="truncate font-semibold text-zinc-800">{product?.title || "Sin producto"}</p><div className="mt-1 flex items-center gap-2"><span className="font-mono text-xs font-black text-zinc-950">{product?.sku || "SKU no informado"}</span>{item.items.length > 1 ? <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold">+{item.items.length - 1}</span> : null}</div></td><td className="px-4 py-4"><StatusBadge value={item.displayStatus} /></td><td className="px-4 py-4 text-zinc-600">{shortDate(item.updatedAt || item.createdAt)}</td><td className="px-5 py-4 text-right"><button type="button" onClick={() => setSelected(item)} className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-bold text-zinc-700 hover:border-zinc-400 hover:bg-white"><Eye className="h-4 w-4" />Ver contenido</button></td></tr>;
              })}
            </tbody>
          </table>
        </div>
        {!loading && data.items.length === 0 ? <div className="flex flex-col items-center px-5 py-16 text-center"><PackageOpen className="h-10 w-10 text-zinc-250" /><p className="mt-3 font-bold text-zinc-700">No hay devoluciones para estos filtros</p><p className="mt-1 text-sm text-zinc-400">Conecta la cuenta o ajusta la búsqueda.</p></div> : null}
        <footer className="flex flex-col gap-3 border-t border-zinc-800 bg-zinc-950 px-5 py-4 text-sm text-white sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3"><span className="rounded-lg bg-[#ffe600] px-2.5 py-1 text-xs font-black text-zinc-950">Página {data.page} de {data.totalPages}</span><span className="font-semibold text-zinc-300">Mostrando {firstVisible}–{lastVisible} de {data.total}</span></div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white px-4 font-black text-zinc-950 transition hover:bg-[#ffe600] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-zinc-800 disabled:text-zinc-500"><ChevronLeft className="h-4 w-4" />Anterior</button>
            <button type="button" disabled={page >= data.totalPages || loading} onClick={() => setPage((value) => value + 1)} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#ffe600] bg-[#ffe600] px-4 font-black text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-zinc-800 disabled:text-zinc-500">Siguiente<ChevronRight className="h-4 w-4" /></button>
          </div>
        </footer>
      </section>
      {selected ? <ReturnDetail value={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
