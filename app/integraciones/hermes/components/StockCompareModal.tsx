"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import type { CatalogStockRow } from "./HermesViewState";

export type HermesSupplyRow = {
  ean: string;
  stock: number;
  idTienda: string;
  when?: string | null;
  successful?: boolean;
};

type StockCompareModalProps = {
  title: string;
  subtitle?: string;
  rows: CatalogStockRow[];
  hermesSupplies: HermesSupplyRow[];
  onClose: () => void;
};

export default function StockCompareModal({
  title,
  subtitle,
  rows,
  hermesSupplies,
  onClose,
}: StockCompareModalProps) {
  const [query, setQuery] = useState("");
  const [entity, setEntity] = useState<string>("all");
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [tab, setTab] = useState<"gestion" | "hermes">("gestion");

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const hermesByEan = useMemo(() => {
    const map = new Map<string, { total: number; warehouses: number; latest: HermesSupplyRow | null }>();
    for (const supply of hermesSupplies) {
      const key = supply.ean.trim();
      if (!key) continue;
      const prev = map.get(key) ?? { total: 0, warehouses: 0, latest: null };
      prev.total += Number(supply.stock) || 0;
      prev.warehouses += 1;
      if (!prev.latest) prev.latest = supply;
      map.set(key, prev);
    }
    return map;
  }, [hermesSupplies]);

  const entities = useMemo(
    () =>
      [...new Set(rows.map((row) => row.entityLabel || row.entity || "—").filter(Boolean))].sort((a, b) =>
        String(a).localeCompare(String(b)),
      ),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (onlyDiff && row.diff === 0) return false;
      const label = row.entityLabel || row.entity || "—";
      if (entity !== "all" && label !== entity) return false;
      if (!q) return true;
      return [row.ean, row.sku, row.store, label].join(" ").toLowerCase().includes(q);
    });
  }, [rows, query, entity, onlyDiff]);

  const stats = useMemo(() => {
    const diffs = rows.filter((row) => row.diff !== 0).length;
    const hermesEans = hermesByEan.size;
    const stores = new Set(rows.map((row) => `${row.entity}|${row.store}`)).size;
    return { diffs, hermesEans, stores, rows: rows.length };
  }, [rows, hermesByEan]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-zinc-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[95vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl border border-zinc-300 bg-white shadow-2xl sm:max-h-[92vh] sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-black text-zinc-950 sm:text-base">{title}</p>
            {subtitle ? <p className="mt-0.5 text-xs font-medium text-zinc-600">{subtitle}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold">
              <span className="rounded-lg bg-white px-2.5 py-1 text-zinc-800 ring-1 ring-zinc-200">
                {stats.rows} filas Gestion
              </span>
              <span className="rounded-lg bg-white px-2.5 py-1 text-zinc-800 ring-1 ring-zinc-200">
                {stats.stores} tiendas
              </span>
              <span
                className={`rounded-lg px-2.5 py-1 ring-1 ring-inset ${
                  stats.diffs
                    ? "bg-rose-50 text-rose-800 ring-rose-200"
                    : "bg-emerald-50 text-emerald-800 ring-emerald-200"
                }`}
              >
                {stats.diffs} diferencias SAT/Dyn
              </span>
              <span className="rounded-lg bg-sky-50 px-2.5 py-1 text-sky-900 ring-1 ring-sky-200">
                {stats.hermesEans} EAN en HermesDb
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-300 bg-white p-2 text-zinc-700 hover:bg-zinc-100"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div className="flex rounded-xl border border-zinc-300 bg-zinc-100 p-1">
            <button
              type="button"
              onClick={() => setTab("gestion")}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                tab === "gestion" ? "bg-zinc-950 text-white" : "text-zinc-700"
              }`}
            >
              Gestion SAT/Dyn
            </button>
            <button
              type="button"
              onClick={() => setTab("hermes")}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                tab === "hermes" ? "bg-zinc-950 text-white" : "text-zinc-700"
              }`}
            >
              HermesDb → MODDO
            </button>
          </div>

          {tab === "gestion" ? (
            <>
              <label className="relative min-w-[12rem] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar tienda, EAN, SKU…"
                  className="w-full rounded-xl border border-zinc-300 bg-white py-2 pl-9 pr-3 text-sm font-semibold text-zinc-950 outline-none ring-zinc-900/10 placeholder:font-medium placeholder:text-zinc-500 focus:ring-2"
                />
              </label>
              <select
                value={entity}
                onChange={(event) => setEntity(event.target.value)}
                className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900"
              >
                <option value="all">Todas las entidades</option>
                {entities.map((item) => (
                  <option key={String(item)} value={String(item)}>
                    {item}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-800">
                <input
                  type="checkbox"
                  checked={onlyDiff}
                  onChange={(event) => setOnlyDiff(event.target.checked)}
                  className="rounded border-zinc-400"
                />
                Solo diferencias
              </label>
            </>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
          {tab === "gestion" ? (
            filtered.length === 0 ? (
              <p className="py-12 text-center text-sm font-medium text-zinc-600">
                Sin filas con estos filtros.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-300">
                <table className="w-full min-w-[52rem] text-left text-xs">
                  <thead className="sticky top-0 bg-zinc-950 text-[10px] uppercase tracking-wide text-zinc-300">
                    <tr>
                      <th className="px-3 py-2.5 text-white">Entidad</th>
                      <th className="px-3 py-2.5 text-white">Tienda</th>
                      <th className="px-3 py-2.5 text-white">EAN / SKU</th>
                      <th className="px-3 py-2.5 text-right text-white">SAT</th>
                      <th className="px-3 py-2.5 text-right text-white">Dynamics</th>
                      <th className="px-3 py-2.5 text-right text-white">Diff</th>
                      <th className="px-3 py-2.5 text-right text-white">HermesDb</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 bg-white">
                    {filtered.map((row) => {
                      const hermes = hermesByEan.get(row.ean.trim());
                      return (
                        <tr
                          key={`${row.entity ?? ""}-${row.ean}-${row.store}-${row.sku}`}
                          className={row.diff !== 0 ? "bg-rose-50/70" : undefined}
                        >
                          <td className="px-3 py-2.5 font-bold text-zinc-900">
                            {row.entityLabel ?? row.entity ?? "—"}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-zinc-900">{row.store}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-zinc-950">{row.ean || "—"}</div>
                            <div className="font-medium text-zinc-700">{row.sku || "—"}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-bold text-zinc-950">
                            {row.satStock}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-bold text-zinc-950">
                            {row.dynStock}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right tabular-nums font-black ${
                              row.diff === 0 ? "text-zinc-500" : "text-rose-700"
                            }`}
                          >
                            {row.diff > 0 ? `+${row.diff}` : row.diff}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {hermes ? (
                              <div>
                                <div className="tabular-nums font-bold text-sky-900">{hermes.total}</div>
                                <div className="text-[10px] font-semibold text-sky-700">
                                  {hermes.warehouses} wh MODDO
                                </div>
                              </div>
                            ) : (
                              <span className="font-semibold text-zinc-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : hermesSupplies.length === 0 ? (
            <p className="py-12 text-center text-sm font-medium text-zinc-600">
              No hay suministros Stock INCREMENTAL en HermesDb para estos EAN (últimos 7 días).
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-zinc-300">
              <table className="w-full min-w-[36rem] text-left text-xs">
                <thead className="sticky top-0 bg-zinc-950 text-[10px] uppercase tracking-wide text-zinc-300">
                  <tr>
                    <th className="px-3 py-2.5 text-white">EAN</th>
                    <th className="px-3 py-2.5 text-white">Warehouse / tienda</th>
                    <th className="px-3 py-2.5 text-right text-white">Stock enviado</th>
                    <th className="px-3 py-2.5 text-white">Cuándo</th>
                    <th className="px-3 py-2.5 text-white">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 bg-white">
                  {hermesSupplies.map((supply, index) => (
                    <tr key={`${supply.ean}-${supply.idTienda}-${index}`}>
                      <td className="px-3 py-2.5 font-semibold text-zinc-950">{supply.ean}</td>
                      <td className="px-3 py-2.5 font-semibold text-zinc-900">{supply.idTienda}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-black text-sky-900">
                        {supply.stock}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-zinc-700">
                        {supply.when ? new Date(supply.when).toLocaleString("es-CL") : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            supply.successful
                              ? "bg-emerald-50 text-emerald-800"
                              : "bg-zinc-100 text-zinc-600"
                          }`}
                        >
                          {supply.successful ? "OK" : "—"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-zinc-200 bg-zinc-50 px-4 py-2 text-[11px] font-medium text-zinc-600 sm:px-5">
          HermesDb = stock del último payload INCREMENTAL enviado a MODDO (por EAN). No es stock en vivo de
          tienda Gestion; sirve para ver si HERMES lo está empujando.
        </div>
      </div>
    </div>
  );
}
