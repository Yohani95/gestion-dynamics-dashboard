"use client";

import { useEffect, useMemo, useState } from "react";
import { Clock3, Download, RefreshCw, Search, Store } from "lucide-react";
import { downloadXlsxWorkbook } from "@/lib/exportUtils";
import {
  PICKING_BANNERS,
  type PickingBannerCode,
  type PickingReport,
  type PickingStoreRow,
} from "@/lib/hermes/pickingTypes";

const PAGE_SIZE = 25;

function santiagoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
}

function daysBefore(day: string, amount: number) {
  const cursor = new Date(`${day}T12:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() - amount);
  return cursor.toISOString().slice(0, 10);
}

function formatMinutes(value: number | null) {
  if (value == null) return "—";
  if (value < 60) return `${value} min`;
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  if (hours < 48) return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} d ${rest} h` : `${days} d`;
}

function formatWhen(value: string) {
  if (!value) return "—";
  const [date, time] = value.split("T");
  if (!date || !time) return value;
  const [year, month, day] = date.split("-");
  return `${day}-${month}-${year} ${time.slice(0, 5)}`;
}

function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400">{label}</p>
      <p className="mt-2 text-2xl font-black tracking-tight text-zinc-950">{value}</p>
      <p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p>
    </article>
  );
}

function StoreCards({ rows }: { rows: PickingStoreRow[] }) {
  if (!rows.length) {
    return <p className="text-sm text-zinc-500">No hay tiendas en este rango.</p>;
  }
  return (
    <div className="grid gap-3 md:hidden">
      {rows.map((row) => (
        <article key={`${row.banner}-${row.store}`} className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-bold text-zinc-950">{row.store}</h3>
              <p className="text-xs text-zinc-500">{row.bannerLabel}</p>
            </div>
            <p className="text-sm font-black text-zinc-950">{formatPercent(row.rejectRate)}</p>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-xs text-zinc-400">Pedidos</dt>
              <dd className="font-semibold text-zinc-900">{row.orders}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Rechazo total / parcial</dt>
              <dd className="font-semibold text-zinc-900">{row.rejected} / {row.partial}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Mediana aceptar</dt>
              <dd className="font-semibold text-zinc-900">{formatMinutes(row.acceptMedianMinutes)}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-400">Mediana retiro</dt>
              <dd className="font-semibold text-zinc-900">{formatMinutes(row.pickupMedianMinutes)}</dd>
            </div>
          </dl>
        </article>
      ))}
    </div>
  );
}

export default function PickeoPage() {
  const today = santiagoToday();
  const [from, setFrom] = useState(daysBefore(today, 6));
  const [to, setTo] = useState(today);
  const [banner, setBanner] = useState<PickingBannerCode | "ALL">("ALL");
  const [store, setStore] = useState("ALL");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<PickingReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  async function load(next?: { from?: string; to?: string; banner?: PickingBannerCode | "ALL" }) {
    const rangeFrom = next?.from ?? from;
    const rangeTo = next?.to ?? to;
    const rangeBanner = next?.banner ?? banner;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ from: rangeFrom, to: rangeTo });
      if (rangeBanner !== "ALL") params.set("banner", rangeBanner);
      const response = await fetch(`/api/hermes/pickeo?${params.toString()}`, { cache: "no-store" });
      const payload = (await response.json()) as PickingReport & { error?: string };
      if (!response.ok) throw new Error(payload.error || "No fue posible consultar el pickeo.");
      setReport(payload);
      setStore("ALL");
      setPage(1);
    } catch (cause) {
      setReport(null);
      setError(cause instanceof Error ? cause.message : "No fue posible consultar el pickeo.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // La primera carga usa el rango por defecto de 7 días.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stores = useMemo(() => report?.stores ?? [], [report]);
  const visibleStores = store === "ALL" ? stores : stores.filter((row) => `${row.banner}|${row.store}` === store);
  const focusedStore = visibleStores.length === 1 && store !== "ALL" ? visibleStores[0] : null;
  const storeOptions = useMemo(
    () => [...stores].sort((a, b) => a.store.localeCompare(b.store, "es") || a.bannerLabel.localeCompare(b.bannerLabel, "es")),
    [stores],
  );

  const filteredRejections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (report?.rejections ?? []).filter((row) => {
      if (store !== "ALL" && `${row.banner}|${row.store}` !== store) return false;
      if (!needle) return true;
      return [row.orderId, row.store, row.sku, row.reason ?? "", row.bannerLabel]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [report, query, store]);

  const pageCount = Math.max(1, Math.ceil(filteredRejections.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filteredRejections.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  async function exportExcel() {
    if (!report) return;
    setExporting(true);
    setError("");
    try {
      await downloadXlsxWorkbook({
        filename: `pickeo-tienda-${report.from}_${report.to}.xlsx`,
        sheets: [
          {
            name: "Resumen",
            headers: ["Indicador", "Valor"],
            rows: [
              ["Desde", report.from],
              ["Hasta", report.to],
              ["Pedidos", cardOrders],
              ["Aceptados", cardAccepted],
              ["Rechazo total", cardRejected],
              ["Rechazo sin hora", cardRejectedWithoutTime],
              ["Rechazo parcial", cardPartial],
              ["Mediana en aceptar", formatMinutes(cardAcceptMedian)],
              ["Promedio en aceptar", formatMinutes(cardAcceptAvg)],
              ["Pedidos con hora de aceptación", cardAcceptCount],
              ["Mediana hasta retiro", formatMinutes(cardPickupMedian)],
              ["Promedio hasta retiro", formatMinutes(cardPickupAvg)],
              ["Pedidos con hora de retiro", cardPickupCount],
              ["Tienda", focusedStore ? `${focusedStore.store} · ${focusedStore.bannerLabel}` : "Todas"],
            ],
          },
          {
            name: "Tiendas",
            headers: [
              "Tienda",
              "Banner",
              "Pedidos",
              "Aceptados",
              "Rechazo total",
              "Rechazo parcial",
              "% rechazo",
              "Mediana aceptar (min)",
              "Promedio aceptar (min)",
              "Mediana retiro (min)",
              "Promedio retiro (min)",
            ],
            rows: visibleStores.map((row) => [
              row.store,
              row.bannerLabel,
              row.orders,
              row.accepted,
              row.rejected,
              row.partial,
              formatPercent(row.rejectRate),
              row.acceptMedianMinutes,
              row.acceptAvgMinutes,
              row.pickupMedianMinutes,
              row.pickupAvgMinutes,
            ]),
          },
          {
            name: "Rechazos",
            headers: [
              "Pedido",
              "Banner",
              "Tienda",
              "Tipo",
              "SKU",
              "Cantidad",
              "Aceptadas",
              "Rechazadas",
              "Motivo",
              "Carga",
              "Demora rechazo",
            ],
            rows: filteredRejections.map((row) => [
              row.orderId,
              row.bannerLabel,
              row.store,
              row.kind === "total" ? "Total" : "Parcial",
              row.sku,
              row.quantity,
              row.acceptedQty,
              row.rejectedQty,
              row.reason,
              formatWhen(row.loadedAt),
              row.kind === "total"
                ? row.rejectMinutes == null
                  ? "Sin hora"
                  : formatMinutes(row.rejectMinutes)
                : "",
            ]),
          },
        ],
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible generar el Excel.");
    } finally {
      setExporting(false);
    }
  }

  const totals = report?.totals;
  const cardOrders = focusedStore?.orders ?? totals?.orders ?? 0;
  const cardAccepted = focusedStore?.accepted ?? totals?.accepted ?? 0;
  const cardRejected = focusedStore?.rejected ?? totals?.rejected ?? 0;
  const cardPartial = focusedStore?.partial ?? totals?.partial ?? 0;
  const cardRejectedWithoutTime = focusedStore?.rejectedWithoutTime ?? totals?.rejectedWithoutTime ?? 0;
  const cardAcceptMedian = focusedStore?.acceptMedianMinutes ?? totals?.acceptMedianMinutes ?? null;
  const cardAcceptAvg = focusedStore?.acceptAvgMinutes ?? totals?.acceptAvgMinutes ?? null;
  const cardAcceptCount = focusedStore?.acceptCount ?? totals?.acceptCount ?? 0;
  const cardPickupMedian = focusedStore?.pickupMedianMinutes ?? totals?.pickupMedianMinutes ?? null;
  const cardPickupAvg = focusedStore?.pickupAvgMinutes ?? totals?.pickupAvgMinutes ?? null;
  const cardPickupCount = focusedStore?.pickupCount ?? totals?.pickupCount ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">Gestión ecommerce</p>
          <h2 className="mt-1 text-2xl font-black text-zinc-950 sm:text-3xl">Pickeo de tienda</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-zinc-500">
            Tiempos de aceptación y de paso a pendiente de retiro, más los rechazos de The Line, HIT,
            Comercializadora y AndPac. Las horas salen de Gestión y se leen en horario de Chile.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void exportExcel()}
          disabled={!report || loading || exporting}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 text-sm font-bold text-zinc-950 hover:bg-zinc-100 disabled:opacity-50"
        >
          <Download className={`h-4 w-4 ${exporting ? "animate-pulse" : ""}`} />
          {exporting ? "Generando…" : "Descargar Excel"}
        </button>
      </div>

      <section className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-5">
        <label className="text-xs font-bold text-zinc-500">
          Desde
          <input
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          />
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Hasta
          <input
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          />
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Banner
          <select
            value={banner}
            onChange={(event) => setBanner(event.target.value as PickingBannerCode | "ALL")}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          >
            <option value="ALL">Todos</option>
            {PICKING_BANNERS.map((item) => (
              <option key={item.code} value={item.code}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Tienda
          <select
            value={store}
            onChange={(event) => {
              setStore(event.target.value);
              setPage(1);
            }}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          >
            <option value="ALL">Todas</option>
            {storeOptions.map((item) => (
              <option key={`${item.banner}|${item.store}`} value={`${item.banner}|${item.store}`}>
                {item.store} · {item.bannerLabel}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 text-sm font-bold text-white disabled:opacity-50 md:mt-5"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Consultando…" : "Consultar"}
        </button>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}
      {report?.warnings.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {report.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard label="Pedidos" value={String(cardOrders)} detail={focusedStore ? focusedStore.store : "Cargados en Gestión en el rango"} />
        <MetricCard label="Aceptados" value={String(cardAccepted)} detail="Estadopedido A" />
        <MetricCard
          label="Rechazo total"
          value={String(cardRejected)}
          detail={cardRejectedWithoutTime ? `${cardRejectedWithoutTime} sin hora de rechazo` : "Estadopedido R"}
        />
        <MetricCard label="Rechazo parcial" value={String(cardPartial)} detail="Pedido aceptado con líneas rechazadas" />
        <MetricCard
          label="Mediana en aceptar"
          value={formatMinutes(cardAcceptMedian)}
          detail={`Promedio ${formatMinutes(cardAcceptAvg)} · ${cardAcceptCount} pedidos`}
        />
        <MetricCard
          label="Mediana hasta retiro"
          value={formatMinutes(cardPickupMedian)}
          detail={`Promedio ${formatMinutes(cardPickupAvg)} · ${cardPickupCount} pedidos`}
        />
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Clock3 className="h-4 w-4 text-zinc-700" />
          <h3 className="text-sm font-black text-zinc-950">Estado actual</h3>
        </div>
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {(report?.statuses ?? []).map((item) => (
            <div key={item.status} className="min-w-36 rounded-xl bg-zinc-50 px-3 py-2 ring-1 ring-zinc-200">
              <p className="text-xs font-semibold text-zinc-500">{item.status}</p>
              <p className="mt-1 text-lg font-black text-zinc-950">{item.count}</p>
            </div>
          ))}
          {!report?.statuses.length && <p className="text-sm text-zinc-500">Sin pedidos para este filtro.</p>}
        </div>
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Aceptar mide desde la carga hasta la asignación. El paso a pendiente de retiro mide desde la preparación
          hasta el retiro del operador. El rechazo total todavía no guarda esa hora. El estado actual corresponde
          al rango consultado; al elegir una tienda cambian las tarjetas, el ranking y los rechazos.
          Las tiendas corresponden a la preparación de cada producto, no al destino de retiro. Un pedido
          repartido cuenta una vez en cada tienda que lo prepara y una sola vez en el total general.
        </p>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Store className="h-4 w-4 text-zinc-700" />
          <h3 className="text-sm font-black text-zinc-950">Tiendas</h3>
        </div>
        <StoreCards rows={visibleStores} />
        <div className="hidden overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm md:block">
          <table className="min-w-[920px] w-full bg-white text-left text-sm text-zinc-950">
            <thead>
              <tr className="bg-zinc-950 text-white">
                {["Tienda", "Banner", "Pedidos", "Aceptados", "Rechazo", "Parcial", "% rechazo", "Mediana aceptar", "Promedio aceptar", "Mediana retiro"].map((label) => (
                  <th key={label} className="bg-zinc-950 px-3 py-3 text-xs font-semibold uppercase tracking-wide text-white">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-white text-zinc-950">
              {visibleStores.map((row) => (
                <tr key={`${row.banner}-${row.store}`} className="border-t border-zinc-200 even:bg-zinc-100">
                  <td className="px-3 py-3 font-semibold text-zinc-950">{row.store}</td>
                  <td className="px-3 py-3 text-zinc-800">{row.bannerLabel}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.orders}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.accepted}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.rejected}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.partial}</td>
                  <td className="px-3 py-3 text-zinc-950">{formatPercent(row.rejectRate)}</td>
                  <td className="px-3 py-3 text-zinc-950">{formatMinutes(row.acceptMedianMinutes)}</td>
                  <td className="px-3 py-3 text-zinc-950">{formatMinutes(row.acceptAvgMinutes)}</td>
                  <td className="px-3 py-3 text-zinc-950">{formatMinutes(row.pickupMedianMinutes)}</td>
                </tr>
              ))}
              {!visibleStores.length && (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-zinc-700">No hay tiendas en este rango.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h3 className="text-sm font-black text-zinc-950">Rechazos</h3>
            <p className="mt-1 text-xs text-zinc-500">{filteredRejections.length} líneas</p>
          </div>
          <label className="relative block w-full sm:max-w-xs">
            <span className="sr-only">Buscar rechazo</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Pedido, tienda, SKU o motivo"
              className="w-full rounded-xl border border-zinc-200 py-2 pl-10 pr-3 text-sm text-zinc-900"
            />
          </label>
        </div>

        <div className="grid gap-3 md:hidden">
          {pageRows.map((row, index) => (
            <article key={`${row.orderId}-${row.sku}-${index}`} className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-zinc-950">{row.orderId}</h3>
                  <p className="text-xs text-zinc-500">{row.bannerLabel} · {row.store}</p>
                </div>
                <span className={`rounded-full px-2 py-1 text-[11px] font-bold ${row.kind === "total" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                  {row.kind === "total" ? "Total" : "Parcial"}
                </span>
              </div>
              <p className="mt-3 text-sm font-semibold text-zinc-900">{row.sku || "Sin SKU"}</p>
              <p className="mt-1 text-xs text-zinc-500">
                Cantidad {row.quantity} · aceptadas {row.acceptedQty} · rechazadas {row.rejectedQty}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {row.reason || "Sin motivo"} · {formatWhen(row.loadedAt)} · {row.kind === "total" ? (row.rejectMinutes == null ? "Sin hora de rechazo" : formatMinutes(row.rejectMinutes)) : "Parcial"}
              </p>
            </article>
          ))}
          {!pageRows.length && <p className="text-sm text-zinc-500">No hay rechazos con este filtro.</p>}
        </div>

        <div className="hidden overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm md:block">
          <table className="min-w-[980px] w-full bg-white text-left text-sm text-zinc-950">
            <thead>
              <tr className="bg-zinc-950 text-white">
                {["Pedido", "Banner", "Tienda", "Tipo", "SKU", "Cant.", "Aceptadas", "Rechazadas", "Motivo", "Carga", "Demora"].map((label) => (
                  <th key={label} className="bg-zinc-950 px-3 py-3 text-xs font-semibold uppercase tracking-wide text-white">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-white text-zinc-950">
              {pageRows.map((row, index) => (
                <tr key={`${row.orderId}-${row.sku}-${index}`} className="border-t border-zinc-200 even:bg-zinc-100">
                  <td className="px-3 py-3 font-semibold text-zinc-950">{row.orderId}</td>
                  <td className="px-3 py-3 text-zinc-800">{row.bannerLabel}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.store}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.kind === "total" ? "Total" : "Parcial"}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.sku || "—"}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.quantity}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.acceptedQty}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.rejectedQty}</td>
                  <td className="px-3 py-3 text-zinc-950">{row.reason || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-zinc-950">{formatWhen(row.loadedAt)}</td>
                  <td className="px-3 py-3 text-zinc-950">
                    {row.kind === "total" ? (row.rejectMinutes == null ? "Sin hora" : formatMinutes(row.rejectMinutes)) : "—"}
                  </td>
                </tr>
              ))}
              {!pageRows.length && (
                <tr>
                  <td colSpan={11} className="px-3 py-6 text-zinc-700">No hay rechazos con este filtro.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {filteredRejections.length > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 font-semibold text-zinc-700 disabled:opacity-40"
            >
              Anterior
            </button>
            <p className="text-zinc-500">Página {currentPage} de {pageCount}</p>
            <button
              type="button"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 font-semibold text-zinc-700 disabled:opacity-40"
            >
              Siguiente
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
