"use client";

import { useCallback, useEffect, useState } from "react";
import { Cable, CircleCheck, CircleX, RefreshCw } from "lucide-react";
import type { MeliConnectionsStatus } from "@/lib/meli/types";
import type { MeliAppKey } from "@/lib/meli/config";
import { useMeliAccount } from "./MeliAccountContext";

export default function ConnectionPanel() {
  const { appKey, selectAccount } = useMeliAccount();
  const [status, setStatus] = useState<MeliConnectionsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = status?.accounts.find((account) => account.appKey === appKey) ?? null;

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/meli/oauth/status", { cache: "no-store" });
      const payload = await response.json() as MeliConnectionsStatus & { error?: string };
      if (!response.ok) throw new Error(payload.error || "No fue posible consultar la conexión.");
      setStatus(payload);
      setError(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Error de conexión.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function connect() {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/meli/oauth/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appKey }) });
      const payload = await response.json() as { authorizationUrl?: string; error?: string };
      if (!response.ok || !payload.authorizationUrl) throw new Error(payload.error || "No fue posible iniciar la conexión.");
      window.location.assign(payload.authorizationUrl);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Error inesperado."); setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm(`¿Desconectar ${selected?.displayName ?? "la cuenta"}? Su sincronización se detendrá.`)) return;
    setBusy(true);
    const response = await fetch("/api/meli/oauth/disconnect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appKey }) });
    const payload = await response.json() as { error?: string };
    if (!response.ok) setError(payload.error || "No fue posible desconectar.");
    await load(); setBusy(false);
  }

  return (
    <section className="rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm">
      <div className="mb-5">
        <label htmlFor="meli-account" className="mb-2 block text-xs font-black uppercase tracking-widest text-zinc-500">Aplicación Mercado Libre</label>
        <select id="meli-account" value={appKey} onChange={(event) => selectAccount(event.target.value as MeliAppKey)} className="w-full max-w-sm rounded-xl border border-zinc-400 bg-white px-4 py-2.5 text-sm font-bold text-zinc-950 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-yellow-300">
          <option value="tl-puma">TL Puma</option>
          <option value="latin-brands">Latin Brands</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-100 pt-5">
        <div className="flex items-center gap-3">
          <div className={`rounded-2xl p-3 ${selected?.connected ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-500"}`}>{selected?.connected ? <CircleCheck className="h-5 w-5" /> : <Cable className="h-5 w-5" />}</div>
          <div><p className="text-xs font-black uppercase tracking-widest text-zinc-400">{selected?.displayName ?? "Cuenta vendedora"}</p><p className="font-bold text-zinc-950">{selected?.connected ? `Conectada · Seller ${selected.sellerId}` : selected?.configured === false ? "Credenciales no configuradas" : "No conectada"}</p></div>
        </div>
        {status?.canManage ? <div className="flex gap-2">
          {selected?.connected ? <button type="button" disabled={busy} onClick={disconnect} className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"><CircleX className="h-4 w-4" />Desconectar</button> : <button type="button" disabled={busy || selected?.configured === false} onClick={connect} className="inline-flex items-center gap-2 rounded-xl bg-[#ffe600] px-4 py-2 text-sm font-black text-zinc-950 hover:bg-[#f2d900] disabled:cursor-not-allowed disabled:opacity-50"><Cable className="h-4 w-4" />Autorizar {selected?.displayName}</button>}
        </div> : null}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-t border-zinc-100 pt-4 text-xs text-zinc-600">
        <span>Última sincronización: <strong className="text-zinc-800">{selected?.lastSyncAt ? new Date(selected.lastSyncAt).toLocaleString("es-CL") : "Sin ejecuciones"}</strong></span>
        <span>Estado: <strong className="text-zinc-800">{selected?.lastSyncStatus || "—"}</strong></span>
        <button type="button" onClick={() => void load()} className="ml-auto inline-flex items-center gap-1 font-semibold text-zinc-800"><RefreshCw className="h-3.5 w-3.5" />Actualizar</button>
      </div>
      {error ? <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}
