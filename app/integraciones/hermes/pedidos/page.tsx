"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, Minimize2, RefreshCw, Search, X, WifiOff } from "lucide-react";
import JsonModal from "../components/JsonModal";
import JsonViewer from "../components/JsonViewer";
import { useHermesViewState, type HermesDbOrderRecord } from "../components/HermesViewState";
import { useAdminSession } from "@/app/components/AdminSessionContext";
import { PERMISSION } from "@/lib/authTypes";
import {
  downloadHermesOrderDiagnosisExcel,
  downloadHermesReconciliationExcel,
} from "@/lib/hermes/exportReconciliationExcel";
import type {
  DiagnosisConfidence,
  ModdoPresence,
  NormalizedOrder,
  OrderDiagnosis,
  OrderDifference,
  OrderStage,
  OrderStageStatus,
  ReconciledOrder,
  ReconciliationResponse,
} from "@/lib/hermes/types";

const OrderTraceModal = dynamic(() => import("../components/OrderTraceModal"), { ssr: false });
const TRACE_BUTTON_INTERACTION = "cursor-pointer transition-colors enabled:hover:border-emerald-900 enabled:hover:bg-emerald-800 enabled:hover:text-white enabled:active:bg-emerald-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed";

function eachDate(from: string, to: string) {
  const dates: string[] = [];
  const cursor = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime()) || cursor > end) return [from];
  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

async function readApiJson(response: Response) {
  const text = await response.text();
  const trimmed = text.trimStart();
  if (trimmed.startsWith("<")) {
    throw new Error(
      response.status === 502 || response.status === 504
        ? "El servidor cortó la consulta por tiempo. Vuelve a intentar; si sigue, achica el rango."
        : `El servidor respondió una página de error (HTTP ${response.status}) en lugar de los pedidos.`,
    );
  }
  try {
    return JSON.parse(text) as ReconciliationResponse & { error?: string };
  } catch {
    throw new Error("La respuesta del servidor no es válida.");
  }
}

function mergeReconciliation(parts: ReconciliationResponse[], from: string, to: string): ReconciliationResponse {
  const seen = new Set<string>();
  const orders: ReconciledOrder[] = [];
  for (const part of parts) {
    for (const item of part.orders) {
      const key = `${item.order.bannerCode}|${item.order.orderId}`;
      if (item.order.orderId && seen.has(key)) continue;
      if (item.order.orderId) seen.add(key);
      orders.push(item);
    }
  }
  orders.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt));

  const totals = { vtex: 0, hermes: 0, sat: 0, dynamics: 0, fulfillment: 0, differences: 0 };
  const byDay = new Map<string, typeof totals>();
  const stages = ["vtex", "hermes", "sat", "dynamics", "fulfillment"] as const;
  for (const item of orders) {
    const date = item.order.createdAt.slice(0, 10);
    const daily = byDay.get(date) ?? { vtex: 0, hermes: 0, sat: 0, dynamics: 0, fulfillment: 0, differences: 0 };
    for (const stage of stages) {
      if (item.stages[stage] === "present") {
        totals[stage] += 1;
        daily[stage] += 1;
      }
    }
    if (item.differences.length) {
      totals.differences += 1;
      daily.differences += 1;
    }
    byDay.set(date, { ...daily });
  }

  return {
    generatedAt: new Date().toISOString(),
    from,
    to,
    banners: [...new Set(parts.flatMap((part) => part.banners))],
    totals,
    daily: [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, dayTotals]) => ({ date, totals: dayTotals })),
    orders,
    warnings: [...new Set(parts.flatMap((part) => part.warnings))],
  };
}

const SLICES_PER_DAY = 6;

const hermesStatusOptions = [
  { value: 0, label: "0 · Pendiente" },
  { value: 1, label: "1 · En proceso" },
  { value: 2, label: "2 · Procesado" },
];

const stages: Array<[OrderStage, string]> = [
  ["vtex", "VTEX"],
  ["hermes", "HERMES DB"],
  ["sat", "SAT"],
  ["dynamics", "Dynamics"],
  ["fulfillment", "EIT / tienda"],
];

const statusUi: Record<OrderStageStatus, { label: string; className: string; icon: typeof Check; help: string }> = {
  present: {
    label: "Presente",
    className: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    icon: Check,
    help: "El pedido existe en esa fuente.",
  },
  missing: {
    label: "Faltante",
    className: "bg-rose-50 text-rose-700 ring-rose-600/20",
    icon: X,
    help: "Ya pasó la gracia y no aparece en esa etapa.",
  },
  pending: {
    label: "En gracia",
    className: "bg-amber-50 text-amber-700 ring-amber-600/20",
    icon: Clock3,
    help: "Pedido reciente (<60 min). Aún no se marca faltante.",
  },
  not_applicable: {
    label: "No aplica",
    className: "bg-zinc-100 text-zinc-600 ring-zinc-500/20",
    icon: X,
    help: "Cancelado, pendiente de pago, o sin stock (NO STOCK): no se exige downstream.",
  },
  unavailable: {
    label: "Sin conexión",
    className: "bg-violet-50 text-violet-700 ring-violet-600/20",
    icon: WifiOff,
    help: "La fuente falló o no está configurada.",
  },
};

const differenceLabel: Record<OrderDifference, string> = {
  missing_stage: "Etapa faltante",
  amount: "Monto distinto",
  line: "Líneas/SKU distintos",
  destination: "Destino distinto",
  no_stock: "Sin stock",
};

const filterLabel: Record<string, string> = {
  ...differenceLabel,
  vtex_only: "Solo en VTEX",
  moddo_present: "Presente en MODDO",
  moddo_missing: "Faltante en MODDO",
  moddo_unavailable: "Sin conexión MODDO",
};

function moddoKey(banner: string, orderId: string) {
  return `${banner}|${orderId}`;
}

type ModdoProbeState = {
  byOrder: Record<string, OrderStageStatus>;
  checked: number;
  total: number;
  done: boolean;
};

const emptyModdoProbe: ModdoProbeState = { byOrder: {}, checked: 0, total: 0, done: false };

function isVtexOnly(item: ReconciledOrder) {
  return item.stages.vtex === "present" && item.stages.hermes !== "present";
}

function StageBadge({ status, help }: { status: OrderStageStatus; help?: string }) {
  const ui = statusUi[status];
  if (!ui) return null;
  const Icon = ui.icon;
  return (
    <span
      title={help ?? ui.help}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold ring-1 ring-inset ${ui.className}`}
    >
      <Icon className="h-3 w-3" />
      {ui.label}
    </span>
  );
}

function StageRow({
  item,
  moddo = null,
  moddoLoading = false,
}: {
  item: ReconciledOrder;
  moddo?: OrderStageStatus | null;
  moddoLoading?: boolean;
}) {
  const cells: Array<{ key: string; label: string; status: OrderStageStatus | null; help?: string }> = [];
  for (const [key, label] of stages) {
    if (key === "hermes") {
      cells.push({
        key: "moddo",
        label: "MODDO",
        status: moddo,
        help: "Consulta en vivo a MODDO. No es la copia guardada en HermesDb.",
      });
    }
    cells.push({ key, label, status: item.stages[key] ?? null });
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      {cells.map((cell) => (
        <span key={cell.key} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-bold text-zinc-600">
          {cell.label}
          {cell.key === "moddo" && moddoLoading && !cell.status ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-1 text-[11px] font-bold text-zinc-600 ring-1 ring-inset ring-zinc-500/20">
              <Clock3 className="h-3 w-3" />
              Consultando
            </span>
          ) : (
            <StageBadge status={cell.status ?? "unavailable"} help={cell.help} />
          )}
        </span>
      ))}
    </div>
  );
}

function OrderDetail({
  item,
  tall = false,
  moddoOrder = null,
}: {
  item: ReconciledOrder;
  tall?: boolean;
  moddoOrder?: NormalizedOrder | null;
}) {
  const available = stages.filter(([key]) => item.sources?.[key]);
  const tabs: Array<{ key: string; label: string }> = [];
  for (const [key, label] of available) {
    if (key === "hermes" && moddoOrder) tabs.push({ key: "moddo", label: "MODDO" });
    tabs.push({ key, label });
  }
  if (moddoOrder && !tabs.some((tabItem) => tabItem.key === "moddo")) tabs.unshift({ key: "moddo", label: "MODDO" });
  const [tab, setTab] = useState(tabs[0]?.key ?? "vtex");
  return (
    <div className={tall ? "space-y-3" : "border-t border-zinc-200 bg-zinc-50/70 p-4 sm:p-6"}>
      <div className="mb-3 flex flex-wrap gap-2">
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
              tab === key ? "bg-zinc-950 text-white" : "bg-white text-zinc-600 ring-1 ring-zinc-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "moddo" && (
        <p className="mb-2 text-xs text-zinc-500">Fuente: pedido consultado en vivo en MODDO.</p>
      )}
      {tab === "hermes" && (
        <p className="mb-2 text-xs text-zinc-500">
          Fuente: tabla <code className="rounded bg-zinc-200 px-1">HermesDb.dbo.moddo_orders</code> (pedido
          persistido por el worker). La pestaña MODDO, cuando aparece, es la consulta en vivo.
        </p>
      )}
      <JsonViewer value={tab === "moddo" ? moddoOrder?.rawJson : item.sources?.[tab as OrderStage]?.rawJson} tall={tall} />
    </div>
  );
}

const confidenceUi: Record<DiagnosisConfidence, { label: string; className: string }> = {
  confirmed: { label: "Confirmada", className: "bg-rose-100 text-rose-800 ring-rose-600/20" },
  probable: { label: "Probable", className: "bg-amber-100 text-amber-900 ring-amber-600/20" },
  unknown: { label: "Sin confirmar", className: "bg-zinc-200 text-zinc-700 ring-zinc-500/20" },
};

function diagnosisConfidenceUi(confidence: DiagnosisConfidence, healthy: boolean, warning = false) {
  if (warning) {
    return { label: "Advertencia", className: "bg-amber-100 text-amber-900 ring-amber-600/20" };
  }
  return healthy
    ? { label: "Sin incidencia", className: "bg-emerald-100 text-emerald-800 ring-emerald-600/20" }
    : confidenceUi[confidence];
}

function EvidenceList({ diagnosis }: { diagnosis: OrderDiagnosis }) {
  return (
    <details className="rounded-xl border border-zinc-200 bg-white p-3">
      <summary className="cursor-pointer text-xs font-black text-zinc-800">
        Evidencia general y fuentes revisadas
      </summary>
      <ul className="mt-3 space-y-2">
        {diagnosis.evidence.map((item, index) => (
          <li key={`${item.source}-${index}`} className="text-xs text-zinc-700">
            <span className="font-black text-zinc-950">{item.source}</span>
            {" · "}
            <span className="font-bold">{item.summary}</span>
            {item.detail ? <p className="mt-0.5 break-words text-zinc-600">{item.detail}</p> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function DiagnosisPanel({
  diagnosis,
  exporting,
  onExport,
}: {
  diagnosis: OrderDiagnosis;
  exporting: boolean;
  onExport: () => void;
}) {
  const healthy = diagnosis.cause === "sin_incidencia";
  const confidence = diagnosisConfidenceUi(diagnosis.confidence, healthy);
  return (
    <section
      aria-label="Diagnóstico automático del pedido"
      aria-live="polite"
      className={`mx-4 mb-4 overflow-hidden rounded-2xl border ${
        healthy ? "border-emerald-300 bg-emerald-50/40" : "border-amber-300 bg-amber-50/40"
      }`}
    >
      <div className={`flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-start sm:justify-between ${
        healthy ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"
      }`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className={`text-xs font-black uppercase tracking-[0.16em] ${
              healthy ? "text-emerald-800" : "text-amber-800"
            }`}>
              Diagnóstico automático
            </p>
            <span className={`rounded-full px-2 py-1 text-[11px] font-black ring-1 ring-inset ${confidence.className}`}>
              {confidence.label}
            </span>
          </div>
          <h4 className="mt-2 text-base font-black text-zinc-950">{diagnosis.title}</h4>
          <p className="mt-1 text-sm font-semibold text-zinc-800">{diagnosis.action}</p>
          <p className="mt-1 text-xs font-bold text-zinc-600">Responsable sugerido: {diagnosis.owner}</p>
        </div>
        <button
          type="button"
          onClick={onExport}
          disabled={exporting}
          className={`inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border bg-white px-3 py-2 text-xs font-black text-zinc-900 disabled:opacity-50 ${
            healthy ? "border-emerald-300 hover:bg-emerald-100" : "border-amber-300 hover:bg-amber-100"
          }`}
        >
          <Download className="h-4 w-4" />
          {exporting ? "Generando…" : "Descargar diagnóstico"}
        </button>
      </div>

      <div className="space-y-3 p-3 sm:p-4">
        <EvidenceList diagnosis={diagnosis} />

        {diagnosis.warnings.length > 0 && (
          <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs font-semibold text-violet-900">
            <p className="font-black">Diagnóstico parcial</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {diagnosis.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        )}

        {diagnosis.lines.length > 0 ? (
          <>
            <div className="space-y-3 md:hidden">
              {diagnosis.lines.map((line, index) => {
                const lineHealthy = line.cause === "sin_incidencia";
                const lineWarning = line.cause === "sin_stock_recuperado";
                const lineConfidence = diagnosisConfidenceUi(line.confidence, lineHealthy, lineWarning);
                return (
                  <article key={`${line.skuId}-${line.sku}-${index}`} className="rounded-xl border border-zinc-200 bg-white p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-black text-zinc-950">{line.sku || line.skuId || "SKU sin identificar"}</p>
                        <p className="mt-0.5 text-xs font-semibold text-zinc-600">
                          VTEX {line.skuId ?? "—"} · EAN {line.ean ?? "—"} · talla {line.size ?? "—"}
                        </p>
                      </div>
                      <span className={`rounded-full px-2 py-1 text-[10px] font-black ring-1 ring-inset ${lineConfidence.className}`}>
                        {lineConfidence.label}
                      </span>
                    </div>
                    <p className={`mt-3 text-sm font-black ${lineHealthy ? "text-emerald-800" : lineWarning ? "text-amber-800" : "text-rose-800"}`}>
                      {line.title}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-zinc-700">{line.action}</p>
                    <p className="mt-1 text-[11px] font-bold text-zinc-500">{line.owner}</p>
                    <details className="mt-3 rounded-lg bg-zinc-50 p-2">
                      <summary className="cursor-pointer text-xs font-black text-zinc-700">Ver evidencia</summary>
                      <ul className="mt-2 space-y-2">
                        {line.evidence.map((item, evidenceIndex) => (
                          <li key={`${item.source}-${evidenceIndex}`} className="text-xs text-zinc-700">
                            <strong>{item.source}:</strong> {item.summary}
                            {item.detail ? <p className="mt-0.5 break-words text-zinc-500">{item.detail}</p> : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </article>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto rounded-xl border border-zinc-200 bg-white md:block">
              <table className="w-full min-w-[900px] text-left text-xs">
                <caption className="sr-only">Diagnóstico automático por línea del pedido</caption>
                <thead className="bg-zinc-950 text-zinc-300">
                  <tr>
                    <th scope="col" className="px-3 py-3 text-white">SKU / EAN</th>
                    <th scope="col" className="px-3 py-3">Talla</th>
                    <th scope="col" className="px-3 py-3">Diagnóstico</th>
                    <th scope="col" className="px-3 py-3">Acción</th>
                    <th scope="col" className="px-3 py-3">Evidencia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {diagnosis.lines.map((line, index) => (
                    <tr key={`${line.skuId}-${line.sku}-${index}`} className="align-top">
                      <td className="px-3 py-3">
                        <p className="font-black text-zinc-950">{line.sku || "—"}</p>
                        <p className="mt-1 text-zinc-600">VTEX {line.skuId ?? "—"} · {line.ean ?? "sin EAN"}</p>
                      </td>
                      <td className="px-3 py-3 font-bold text-zinc-700">{line.size ?? "—"}</td>
                      <td className="px-3 py-3">
                        <p className={`font-black ${line.cause === "sin_incidencia" ? "text-emerald-800" : line.cause === "sin_stock_recuperado" ? "text-amber-800" : "text-rose-800"}`}>
                          {line.title}
                        </p>
                        <span className={`mt-1 inline-flex rounded-full px-2 py-1 text-[10px] font-black ring-1 ring-inset ${diagnosisConfidenceUi(line.confidence, line.cause === "sin_incidencia", line.cause === "sin_stock_recuperado").className}`}>
                          {diagnosisConfidenceUi(line.confidence, line.cause === "sin_incidencia", line.cause === "sin_stock_recuperado").label}
                        </span>
                      </td>
                      <td className="max-w-xs px-3 py-3">
                        <p className="font-semibold text-zinc-800">{line.action}</p>
                        <p className="mt-1 font-bold text-zinc-500">{line.owner}</p>
                      </td>
                      <td className="max-w-sm px-3 py-3">
                        <details>
                          <summary className="cursor-pointer font-black text-zinc-800">
                            {line.evidence.length} comprobaciones
                          </summary>
                          <ul className="mt-2 space-y-2">
                            {line.evidence.map((item, evidenceIndex) => (
                              <li key={`${item.source}-${evidenceIndex}`} className="text-zinc-600">
                                <strong className="text-zinc-900">{item.source}:</strong> {item.summary}
                                {item.detail ? <p className="mt-0.5 break-words">{item.detail}</p> : null}
                              </li>
                            ))}
                          </ul>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="rounded-xl border border-zinc-200 bg-white p-3 text-sm font-semibold text-zinc-700">
            {healthy
              ? "El pedido ya fue procesado; no se ejecutó diagnóstico causal de productos."
              : "El pedido no entregó líneas analizables; revisa la evidencia general."}
          </p>
        )}
      </div>
    </section>
  );
}

function OrderJsonPopup({
  item,
  onClose,
  moddo = null,
  waiting = false,
}: {
  item: ReconciledOrder;
  onClose: () => void;
  moddo?: OrderStageStatus | null;
  waiting?: boolean;
}) {
  const [status, setStatus] = useState<OrderStageStatus | null>(moddo);
  const [loading, setLoading] = useState(!moddo);
  useEffect(() => {
    if (moddo) {
      setStatus(moddo);
      setLoading(false);
      return;
    }
    if (waiting) {
      setStatus(null);
      setLoading(true);
      return;
    }
    let active = true;
    const params = new URLSearchParams({ banner: item.order.bannerCode, moddoOnly: "1" });
    fetch(`/api/hermes/orders/${encodeURIComponent(item.order.orderId)}?${params}`, { cache: "no-store" })
      .then(async (response) => {
        const json = (await response.json().catch(() => ({}))) as { moddo?: { status?: OrderStageStatus } };
        if (!active) return;
        setStatus(response.ok && json.moddo?.status ? json.moddo.status : "unavailable");
      })
      .catch(() => {
        if (active) setStatus("unavailable");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item.order.bannerCode, item.order.orderId, moddo, waiting]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-zinc-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`JSON pedido ${item.order.orderId}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-zinc-300 bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-black text-zinc-950 sm:text-base">{item.order.orderId}</p>
            <p className="mt-0.5 text-xs font-medium text-zinc-600">
              {item.order.bannerCode} · {new Date(item.order.createdAt).toLocaleString("es-CL")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {stages.map(([key, label]) => (
                <span key={key} className="contents">
                  {key === "hermes" && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-zinc-600">
                      MODDO
                      {loading && !status ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-1 text-[11px] font-bold text-zinc-600 ring-1 ring-inset ring-zinc-500/20">
                          <Clock3 className="h-3 w-3" />
                          Consultando
                        </span>
                      ) : (
                        <StageBadge status={status ?? "unavailable"} help="Consulta en vivo a MODDO." />
                      )}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-zinc-600">
                    {label}
                    <StageBadge status={item.stages[key]} />
                  </span>
                </span>
              ))}
            </div>
            {item.differences.length > 0 && (
              <p className="mt-2 text-xs font-semibold text-rose-700">
                {item.differences.map((diff) => differenceLabel[diff] ?? diff).join(", ")}
              </p>
            )}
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
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <OrderDetail item={item} tall />
        </div>
      </div>
    </div>
  );
}

export default function OrdersPage() {
  const { hasPermission } = useAdminSession();
  const canOperate = hasPermission(PERMISSION.HERMES_OPERATE);
  const { orders: ordersState, setOrders } = useHermesViewState();
  const {
    from,
    to,
    banner,
    difference,
    tableQuery,
    data,
    error,
    lookupOrderId,
    lookupRecord,
    lookupReconciled,
    lookupModdo,
    lookupDiagnosis,
    lookupWarnings,
    lookupExpanded,
    lookupError,
    lookupMessage,
    page,
    pageSize,
  } = ordersState;
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("Consultando");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [diagnosisExporting, setDiagnosisExporting] = useState(false);
  const [editStatus, setEditStatus] = useState<number>(2);
  const [editExternal, setEditExternal] = useState<string>("");
  const [orderModal, setOrderModal] = useState<ReconciledOrder | null>(null);
  const [lookupJsonOpen, setLookupJsonOpen] = useState(false);
  const [traceTarget, setTraceTarget] = useState<{ orderId: string; banner: string } | null>(null);
  const [moddoProbe, setModdoProbe] = useState<ModdoProbeState>(emptyModdoProbe);

  useEffect(() => {
    if (!data) {
      setModdoProbe(emptyModdoProbe);
      return;
    }
    if (!data.orders.length) {
      setModdoProbe({ byOrder: {}, checked: 0, total: 0, done: true });
      return;
    }
    let active = true;
    const queue = data.orders.map((item) => ({ banner: item.order.bannerCode, orderId: item.order.orderId }));
    setModdoProbe({ byOrder: {}, checked: 0, total: queue.length, done: false });
    (async () => {
      const byOrder: Record<string, OrderStageStatus> = {};
      let checked = 0;
      try {
        for (let index = 0; index < queue.length; index += 20) {
          if (!active) return;
          const chunk = queue.slice(index, index + 20);
          const response = await fetch("/api/hermes/orders/moddo-summary", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ orders: chunk }),
          });
          const json = (await response.json().catch(() => ({}))) as {
            results?: Array<{ banner?: string; orderId?: string; status?: OrderStageStatus }>;
          };
          if (!active) return;
          const returned = new Set<string>();
          if (response.ok) {
            for (const row of json.results ?? []) {
              if (!row.banner || !row.orderId || !row.status) continue;
              const key = moddoKey(row.banner, row.orderId);
              byOrder[key] = row.status;
              returned.add(key);
            }
          }
          for (const order of chunk) {
            const key = moddoKey(order.banner, order.orderId);
            if (!returned.has(key)) byOrder[key] = "unavailable";
          }
          checked += chunk.length;
          setModdoProbe({
            byOrder: { ...byOrder },
            checked,
            total: queue.length,
            done: checked >= queue.length,
          });
        }
      } catch {
        if (!active) return;
        for (const order of queue) {
          const key = moddoKey(order.banner, order.orderId);
          if (!byOrder[key]) byOrder[key] = "unavailable";
        }
        setModdoProbe({ byOrder: { ...byOrder }, checked: queue.length, total: queue.length, done: true });
      }
    })();
    return () => {
      active = false;
    };
  }, [data]);

  async function load() {
    const dates = eachDate(from, to);
    const total = dates.length * SLICES_PER_DAY;
    setModdoProbe(emptyModdoProbe);
    setLoading(true);
    setLoadingLabel(`Tramo 1 de ${total}`);
    setOrders({ error: "" });
    try {
      const parts: ReconciliationResponse[] = [];
      let step = 0;
      for (const day of dates) {
        for (let part = 0; part < SLICES_PER_DAY; part += 1) {
          step += 1;
          setLoadingLabel(`Tramo ${step} de ${total}`);
          const response = await fetch(
            `/api/hermes/orders/reconciliation?from=${day}&to=${day}&banner=${banner}&part=${part}&parts=${SLICES_PER_DAY}`,
            { cache: "no-store" },
          );
          const json = await readApiJson(response);
          if (!response.ok) throw new Error(json.error || `No fue posible consultar el ${day}.`);
          parts.push(json);
        }
      }
      setOrders({ data: mergeReconciliation(parts, from, to), page: 1 });
    } catch (value) {
      setOrders({ error: value instanceof Error ? value.message : "Error de consulta." });
    } finally {
      setLoading(false);
      setLoadingLabel("Consultando");
    }
  }

  function applyLookupRecord(record: HermesDbOrderRecord | null) {
    setOrders({ lookupRecord: record, lookupError: "", lookupMessage: "" });
    if (record) {
      setEditStatus(record.status);
      setEditExternal(record.externalStatusId == null ? "" : String(record.externalStatusId));
    }
  }

  async function lookupOrder(event?: FormEvent) {
    event?.preventDefault();
    const orderId = lookupOrderId.trim();
    if (!orderId) {
      setOrders({ lookupError: "Ingresa un número de pedido VTEX o Moddo (ej. 1659…-01 o N124…)." });
      return;
    }
    setLookupLoading(true);
    setOrders({
      lookupError: "",
      lookupMessage: "",
      lookupRecord: null,
      lookupReconciled: null,
      lookupModdo: null,
      lookupDiagnosis: null,
      lookupWarnings: [],
      lookupExpanded: true,
    });
    setLookupJsonOpen(false);
    try {
      const [response, diagnosisResponse] = await Promise.all([
        fetch(
          `/api/hermes/orders/${encodeURIComponent(orderId)}?banner=${encodeURIComponent(banner)}&reconcile=1`,
          { cache: "no-store" },
        ),
        fetch(
          `/api/hermes/orders/${encodeURIComponent(orderId)}/diagnosis?banner=${encodeURIComponent(banner)}`,
          { cache: "no-store" },
        ).catch(() => null),
      ]);
      const [json, diagnosisJson] = await Promise.all([
        response.json(),
        diagnosisResponse
          ? diagnosisResponse.json()
          : Promise.resolve({ error: "La fuente de diagnóstico no respondió." }),
      ]);
      if (!response.ok) throw new Error(json.error || "No se encontró el pedido.");
      applyLookupRecord((json.hermesDb as HermesDbOrderRecord | null) ?? null);
      const diagnosisWarning =
        (!diagnosisResponse || !diagnosisResponse.ok) && diagnosisJson?.error
          ? [`Diagnóstico automático: ${String(diagnosisJson.error)}`]
          : [];
      const moddo = json.moddo as ModdoPresence | null;
      setOrders({
        lookupReconciled: json.reconciled as ReconciledOrder,
        lookupModdo: moddo?.status ? moddo : null,
        lookupDiagnosis: diagnosisResponse?.ok ? (diagnosisJson as OrderDiagnosis) : null,
        lookupWarnings: [
          ...(Array.isArray(json.warnings) ? json.warnings : []),
          ...diagnosisWarning,
        ],
        lookupExpanded: true,
      });
    } catch (value) {
      setOrders({
        lookupError: value instanceof Error ? value.message : "Error al buscar el pedido.",
        lookupRecord: null,
        lookupReconciled: null,
        lookupModdo: null,
        lookupDiagnosis: null,
        lookupWarnings: [],
      });
    } finally {
      setLookupLoading(false);
    }
  }

  async function saveHermesStatus() {
    if (!lookupRecord) return;
    if (!canOperate) {
      setOrders({ lookupError: "Necesitas permiso de operación HERMES para cambiar el Status." });
      return;
    }
    if (!confirm(`¿Cambiar Status de ${lookupRecord.orderNumber} a ${editStatus}?`)) return;
    setLookupLoading(true);
    setOrders({ lookupError: "", lookupMessage: "" });
    try {
      const externalStatusId =
        editExternal.trim() === "" ? null : Number.parseInt(editExternal.trim(), 10);
      if (editExternal.trim() !== "" && !Number.isInteger(externalStatusId)) {
        throw new Error("ExternalStatusId debe ser un entero o vacío.");
      }
      const response = await fetch(`/api/hermes/orders/${encodeURIComponent(lookupOrderId.trim())}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          banner,
          id: lookupRecord.id,
          status: editStatus,
          externalStatusId,
        }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || "No fue posible actualizar.");
      applyLookupRecord(json.hermesDb as HermesDbOrderRecord);
      setOrders({
        lookupMessage: `Status actualizado: ${json.before?.status} → ${json.hermesDb?.status}.`,
      });
    } catch (value) {
      setOrders({ lookupError: value instanceof Error ? value.message : "Error al actualizar." });
    } finally {
      setLookupLoading(false);
    }
  }

  const orders = useMemo(() => {
    if (!data) return [];
    const query = tableQuery.trim().toLowerCase();
    return data.orders.filter((item) => {
      if (difference === "vtex_only") {
        if (!isVtexOnly(item)) return false;
      } else if (difference === "moddo_present" || difference === "moddo_missing" || difference === "moddo_unavailable") {
        const status = moddoProbe.byOrder[moddoKey(item.order.bannerCode, item.order.orderId)];
        const expected = difference === "moddo_present" ? "present" : difference === "moddo_missing" ? "missing" : "unavailable";
        if (status !== expected) return false;
      } else if (difference !== "all" && !item.differences.includes(difference as OrderDifference)) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        item.order.orderId,
        item.order.orderGroup,
        item.order.bannerCode,
        item.order.status,
        ...item.differences.map((diff) => differenceLabel[diff] ?? diff),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [data, difference, moddoProbe.byOrder, tableQuery]);

  const totalFiltered = orders.length;
  const totalCohort = data?.orders.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = totalFiltered === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const pageEnd = Math.min(safePage * pageSize, totalFiltered);
  const pagedOrders = useMemo(
    () => orders.slice((safePage - 1) * pageSize, safePage * pageSize),
    [orders, safePage, pageSize],
  );

  const differenceCounts = useMemo(() => {
    const counts: Record<string, number> = { all: totalCohort, vtex_only: 0 };
    if (!data) return counts;
    for (const key of ["missing_stage", "no_stock", "amount", "line", "destination"] as OrderDifference[]) {
      counts[key] = data.orders.filter((item) => item.differences.includes(key)).length;
    }
    counts.vtex_only = data.orders.filter(isVtexOnly).length;
    counts.moddo_present = 0;
    counts.moddo_missing = 0;
    counts.moddo_unavailable = 0;
    for (const item of data.orders) {
      const status = moddoProbe.byOrder[moddoKey(item.order.bannerCode, item.order.orderId)];
      if (status === "present") counts.moddo_present += 1;
      else if (status === "missing") counts.moddo_missing += 1;
      else if (status === "unavailable") counts.moddo_unavailable += 1;
    }
    return counts;
  }, [data, moddoProbe.byOrder, totalCohort]);

  function setDifferenceFilter(value: string) {
    setOrders({ difference: value, page: 1 });
  }

  async function exportExcel() {
    if (!data) return;
    setExporting(true);
    try {
      await downloadHermesReconciliationExcel({
        data,
        banner,
        from,
        to,
        differenceFilter: difference,
        filteredOrders: orders,
      });
    } catch (value) {
      setOrders({
        error: value instanceof Error ? value.message : "No fue posible generar el Excel.",
      });
    } finally {
      setExporting(false);
    }
  }

  async function exportDiagnosis() {
    if (!lookupDiagnosis) return;
    setDiagnosisExporting(true);
    try {
      await downloadHermesOrderDiagnosisExcel(lookupDiagnosis);
    } catch (value) {
      setOrders({
        lookupError:
          value instanceof Error
            ? value.message
            : "No fue posible generar el diagnóstico en Excel.",
      });
    } finally {
      setDiagnosisExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">Conciliación diaria</p>
        <h2 className="mt-1 text-2xl font-black text-zinc-950">Pedidos por etapa</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Cohorte desde VTEX. HERMES = HermesDb (<code className="text-xs">moddo_orders</code>). SAT/Dynamics/EIT =
          tablas Gestion. Filtros y resultados se conservan al cambiar de pestaña.
        </p>
      </div>

      <section className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm md:grid-cols-5">
        <label className="text-xs font-bold text-zinc-500">
          Desde
          <input
            type="date"
            value={from}
            onChange={(e) => setOrders({ from: e.target.value })}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          />
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Hasta
          <input
            type="date"
            value={to}
            onChange={(e) => setOrders({ to: e.target.value })}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          />
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Banner
          <select
            value={banner}
            onChange={(e) => setOrders({ banner: e.target.value })}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          >
            <option>THELINE</option>
            <option>HIT</option>
            <option>ANDPAC</option>
          </select>
        </label>
        <label className="text-xs font-bold text-zinc-500">
          Diferencia
          <select
            value={difference}
            onChange={(e) => setDifferenceFilter(e.target.value)}
            className="mt-1 block w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
          >
            <option value="all">Todas ({differenceCounts.all ?? 0})</option>
            <option value="vtex_only">Solo en VTEX ({differenceCounts.vtex_only ?? 0})</option>
            <option value="moddo_present">Presente en MODDO ({differenceCounts.moddo_present ?? 0})</option>
            <option value="moddo_missing">Faltante en MODDO ({differenceCounts.moddo_missing ?? 0})</option>
            <option value="moddo_unavailable">Sin conexión MODDO ({differenceCounts.moddo_unavailable ?? 0})</option>
            <option value="missing_stage">Etapa faltante ({differenceCounts.missing_stage ?? 0})</option>
            <option value="no_stock">Sin stock ({differenceCounts.no_stock ?? 0})</option>
            <option value="amount">Monto ({differenceCounts.amount ?? 0})</option>
            <option value="line">Producto/cantidad ({differenceCounts.line ?? 0})</option>
            <option value="destination">Destino ({differenceCounts.destination ?? 0})</option>
          </select>
        </label>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 text-sm font-bold text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          {loading ? loadingLabel : "Volver a consultar"}
        </button>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-zinc-950">Pedido específico</h3>
            <p className="mt-1 text-xs text-zinc-500">
              Contrasta VTEX → MODDO en vivo → HERMES DB → SAT → Dynamics → EIT. La lista del día no consulta MODDO.
              Si eres ADMIN puedes cambiar <code>Status</code> en HermesDb.
            </p>
          </div>
        </div>
        <form onSubmit={lookupOrder} className="mt-3 grid gap-3 md:grid-cols-[1fr_auto_auto]">
          <label className="text-xs font-bold text-zinc-500">
            Número de pedido
            <span className="relative mt-1 block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                value={lookupOrderId}
                onChange={(e) => setOrders({ lookupOrderId: e.target.value })}
                placeholder="1659021064410-01 o N12446512"
                className="block w-full rounded-xl border border-zinc-200 py-2 pl-10 pr-3 text-sm text-zinc-900"
              />
            </span>
          </label>
          <button
            type="submit"
            disabled={lookupLoading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 text-sm font-bold text-white disabled:opacity-50 md:mt-5"
          >
            {lookupLoading ? "Conciliando…" : "Consultar pedido"}
          </button>
          <button type="button" aria-haspopup="dialog" disabled={!lookupOrderId.trim() || banner === "ALL"} onClick={() => setTraceTarget({ orderId: lookupOrderId.trim(), banner })} className={`h-10 rounded-xl border border-emerald-800 bg-emerald-50 px-4 text-sm font-bold text-emerald-950 disabled:opacity-50 md:mt-5 ${TRACE_BUTTON_INTERACTION}`}>Trazabilidad Excel</button>
        </form>

        {lookupError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
            {lookupError}
          </div>
        )}
        {lookupMessage && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
            {lookupMessage}
          </div>
        )}

        {(lookupReconciled || lookupRecord) && (
          <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50/80">
            <div className="border-b border-zinc-200 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-black text-zinc-950">
                  {lookupReconciled?.order.orderId ?? lookupRecord?.orderNumber}
                </p>
                {lookupReconciled?.differences.length ? (
                  <p className="mt-0.5 text-xs font-semibold text-rose-700">
                    {lookupReconciled.differences.map((diff) => differenceLabel[diff] ?? diff).join(", ")}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs font-semibold text-emerald-700">Sin diferencias</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" aria-haspopup="dialog" onClick={() => setTraceTarget({ orderId: lookupReconciled?.order.orderId || lookupRecord?.orderNumber || lookupOrderId.trim(), banner: lookupReconciled?.order.bannerCode || banner })} className={`rounded-xl border border-emerald-800 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-950 ${TRACE_BUTTON_INTERACTION}`}>Trazabilidad Excel</button>
                {lookupReconciled && (
                  <button
                    type="button"
                    onClick={() => setLookupJsonOpen(true)}
                    className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-100"
                  >
                    Ver JSON
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOrders({ lookupExpanded: !lookupExpanded })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-100"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  {lookupExpanded ? "Minimizar" : "Expandir"}
                </button>
              </div>
              </div>
              {lookupReconciled && (
                <div className="mt-3 overflow-x-auto">
                  <StageRow item={lookupReconciled} moddo={lookupModdo?.status ?? null} />
                </div>
              )}
            </div>

            {lookupExpanded && (
              <>
            {lookupWarnings.length > 0 && (
              <div className="mx-4 mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                {lookupWarnings.join(" · ")}
              </div>
            )}

            {lookupDiagnosis && (
              <DiagnosisPanel
                diagnosis={lookupDiagnosis}
                exporting={diagnosisExporting}
                onExport={exportDiagnosis}
              />
            )}

              <div className="grid gap-4 border-t border-zinc-200 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                {lookupRecord ? (
                  <div className="space-y-3 rounded-xl border border-zinc-300 bg-white p-4 text-sm text-zinc-950">
                    <p className="flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-bold text-zinc-800">OrderNumber:</span>
                      <span className="font-semibold">{lookupRecord.orderNumber}</span>
                    </p>
                    <p className="flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-bold text-zinc-800">General:</span>
                      <span className="font-semibold">{lookupRecord.generalOrderNumber ?? "—"}</span>
                    </p>
                    <p className="flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-bold text-zinc-800">IdSite:</span>
                      <span className="font-semibold">
                        {lookupRecord.idSite ?? "—"} · Canal {lookupRecord.channel ?? "—"}
                      </span>
                    </p>
                    <p className="flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-bold text-zinc-800">Monto:</span>
                      <span className="font-semibold tabular-nums">
                        {lookupRecord.amount != null ? lookupRecord.amount.toLocaleString("es-CL") : "—"}
                      </span>
                    </p>
                    <p className="flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-bold text-zinc-800">Status actual:</span>
                      <span className="font-semibold">
                        {lookupRecord.status} · External {lookupRecord.externalStatusId ?? "—"}
                      </span>
                    </p>
                    <p className="break-all text-xs font-medium text-zinc-700">Id {lookupRecord.id}</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
                    El pedido se concilió, pero no hay fila en HermesDb.moddo_orders para editar Status.
                  </div>
                )}

                <div className="rounded-xl border border-zinc-300 bg-white p-4 text-zinc-950">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-bold text-zinc-800">
                      Nuevo Status
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(Number(e.target.value))}
                        disabled={!canOperate || lookupLoading || !lookupRecord}
                        className="mt-1 block w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-60"
                      >
                        {hermesStatusOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-bold text-zinc-800">
                      ExternalStatusId
                      <input
                        value={editExternal}
                        onChange={(e) => setEditExternal(e.target.value)}
                        disabled={!canOperate || lookupLoading || !lookupRecord}
                        placeholder="ej. 1 o 39"
                        className="mt-1 block w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-60"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={saveHermesStatus}
                    disabled={!canOperate || lookupLoading || !lookupRecord}
                    className="mt-3 inline-flex h-10 items-center justify-center rounded-xl bg-amber-600 px-4 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {canOperate ? "Guardar Status en HermesDb" : "Sin permiso para operar"}
                  </button>
                  <p className="mt-2 text-[11px] font-medium text-zinc-700">
                    Valores vistos en BD: Status 0/1/2 · ExternalStatusId 1 u 39. El worker puede volver a sobrescribir el
                    status en el próximo poll.
                  </p>
                </div>
              </div>
              </>
            )}
          </div>
        )}
      </section>

      <details className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-700 shadow-sm">
        <summary className="cursor-pointer font-bold text-zinc-900">Cómo leer estados y diferencias</summary>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>
            <strong>En gracia</strong>: el pedido VTEX tiene menos de 60 minutos; si falta en otra etapa no se marca
            aún como faltante.
          </li>
          <li>
            <strong>Excluidos de la cohorte</strong>: estados VTEX <code>canceled</code> / cancelado y{" "}
            <code>payment-pending</code> (también <code>waiting-for-payment</code>) no entran a la auditoría VTEX vs
            HERMES.
          </li>
          <li>
            <strong>Solo en VTEX</strong>: el pedido está en VTEX y aún no aparece en HERMES DB (Hermes
            distinto de Presente).
          </li>
          <li>
            <strong>Etapa faltante</strong> (<code>missing_stage</code>): ya pasó la gracia y esa columna está en
            Faltante (ej. Dynamics sin boleta/estado).
          </li>
          <li>
            <strong>Sin stock</strong> (<code>no_stock</code>): en HermesDb el pedido tiene{" "}
            <code>storeId: &quot;NO STOCK&quot;</code> (y suele ir con <code>confirmedInStore: false</code>). Llega a
            HERMES DB pero no se espera SAT/Dynamics/EIT; esas columnas pasan a <strong>No aplica</strong> en lugar de
            Faltante.
          </li>
          <li>
            <strong>MODDO</strong>: una consulta en vivo por pedido. Mientras la tarjeta dice «consultados X de Y», el
            número todavía no está cerrado. El filtro puede quedar en Presente, Faltante o Sin conexión.
          </li>
          <li>
            <strong>HERMES DB</strong>: lectura de <code>HermesDb.dbo.moddo_orders</code> (persistido por el worker
            HERMES/MODDO). No es la API MODDO en vivo.
          </li>
          <li>
            <strong>SAT</strong>: <code>Ges_EcoOrders</code> en Gestion. <strong>Dynamics</strong>:{" "}
            <code>Ges_EstadoEnvioDynamics</code> vía <code>Id_Boleta</code>.
          </li>
        </ul>
      </details>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {(
              [
                { label: "VTEX", value: data.totals.vtex, hint: "" },
                {
                  label: "MODDO",
                  value: moddoProbe.done
                    ? Object.values(moddoProbe.byOrder).filter((status) => status === "present").length
                    : "…",
                  hint: moddoProbe.done || moddoProbe.total === 0 ? "" : `consultados ${moddoProbe.checked} de ${moddoProbe.total}`,
                },
                { label: "HERMES DB", value: data.totals.hermes, hint: "" },
                { label: "SAT", value: data.totals.sat, hint: "" },
                { label: "Dynamics", value: data.totals.dynamics, hint: "" },
                { label: "EIT / tienda", value: data.totals.fulfillment, hint: "" },
                { label: "Diferencias", value: data.totals.differences, hint: "" },
              ] as const
            ).map((card) => (
              <div key={card.label} className="rounded-2xl border border-zinc-200 bg-white p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-zinc-400">{card.label}</p>
                <p className="mt-2 text-3xl font-black tabular-nums text-zinc-950">{card.value}</p>
                {card.hint ? <p className="mt-1 text-xs font-semibold text-zinc-500">{card.hint}</p> : null}
              </div>
            ))}
          </div>

          {data.warnings.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="h-4 w-4" />
                Fuentes parciales
              </div>
              <ul className="mt-2 list-disc pl-5">
                {data.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3">
              <p className="text-sm font-semibold text-zinc-800">
                {totalFiltered === 0 ? (
                  <>0 pedidos con este filtro</>
                ) : (
                  <>
                    Mostrando{" "}
                    <span className="tabular-nums font-black text-zinc-950">
                      {pageStart}–{pageEnd}
                    </span>{" "}
                    de{" "}
                    <span className="tabular-nums font-black text-zinc-950">{totalFiltered}</span>
                    {difference !== "all" ? (
                      <>
                        {" "}
                        · filtro{" "}
                        <span className="font-bold text-rose-700">
                          {filterLabel[difference] ?? difference}
                        </span>
                      </>
                    ) : null}
                    {tableQuery.trim() ? (
                      <>
                        {" "}
                        · búsqueda{" "}
                        <span className="font-bold text-zinc-900">&quot;{tableQuery.trim()}&quot;</span>
                      </>
                    ) : null}
                    {(difference !== "all" || tableQuery.trim()) && totalCohort !== totalFiltered ? (
                      <span className="font-medium text-zinc-500">
                        {" "}
                        (cohorte {totalCohort})
                      </span>
                    ) : null}
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative block min-w-[12rem] flex-1 text-xs font-bold text-zinc-600 sm:min-w-[16rem]">
                  <span className="sr-only">Buscar en tabla</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    value={tableQuery}
                    onChange={(e) => setOrders({ tableQuery: e.target.value, page: 1 })}
                    placeholder="Buscar pedido, banner, estado…"
                    className="w-full rounded-xl border border-zinc-300 bg-white py-2 pl-9 pr-3 text-sm font-semibold text-zinc-950 outline-none ring-zinc-900/10 placeholder:font-medium placeholder:text-zinc-500 focus:ring-2"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-zinc-600">
                  Por página
                  <select
                    value={pageSize}
                    onChange={(e) =>
                      setOrders({ pageSize: Number(e.target.value), page: 1 })
                    }
                    className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm font-semibold text-zinc-900"
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={exportExcel}
                  disabled={exporting || !data.orders.length}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-100 disabled:opacity-50"
                >
                  <Download className={`h-4 w-4 ${exporting ? "animate-pulse" : ""}`} />
                  {exporting ? "Generando…" : "Descargar Excel"}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-zinc-950 text-xs uppercase tracking-wide text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 text-white">Pedido</th>
                    <th className="px-4 py-3">Creación</th>
                    {stages.flatMap(([key, label]) =>
                      key === "hermes"
                        ? [
                            <th key="moddo" className="px-3 py-3">
                              MODDO
                            </th>,
                            <th key={label} className="px-3 py-3">
                              {label}
                            </th>,
                          ]
                        : [
                            <th key={label} className="px-3 py-3">
                              {label}
                            </th>,
                          ],
                    )}
                    <th className="px-4 py-3">Diferencias</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {pagedOrders.map((item) => (
                    <FragmentRow
                      key={`${item.order.bannerCode}-${item.order.orderId}`}
                      item={item}
                      moddo={moddoProbe.byOrder[moddoKey(item.order.bannerCode, item.order.orderId)] ?? null}
                      moddoWaiting={!moddoProbe.byOrder[moddoKey(item.order.bannerCode, item.order.orderId)] && !moddoProbe.done}
                      onOpen={() => setOrderModal(item)}
                      onTrace={() => setTraceTarget({ orderId: item.order.orderId, banner: item.order.bannerCode })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {orders.length === 0 && (
              <p className="p-8 text-center text-sm text-zinc-500">
                {data.orders.length ? "No hay pedidos con ese filtro." : "VTEX no devolvió pedidos para la cohorte."}
              </p>
            )}
            {totalFiltered > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-4 py-3">
                <p className="text-xs font-medium text-zinc-600">
                  Página <span className="tabular-nums font-bold text-zinc-900">{safePage}</span> de{" "}
                  <span className="tabular-nums font-bold text-zinc-900">{totalPages}</span>
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setOrders({ page: safePage - 1 })}
                    className="inline-flex items-center gap-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setOrders({ page: safePage + 1 })}
                    className="inline-flex items-center gap-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 disabled:opacity-40"
                  >
                    Siguiente
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {traceTarget && <OrderTraceModal key={`${traceTarget.banner}|${traceTarget.orderId}`} orderId={traceTarget.orderId} banner={traceTarget.banner} onClose={() => setTraceTarget(null)} />}
      {orderModal && (
        <OrderJsonPopup
          item={orderModal}
          moddo={moddoProbe.byOrder[moddoKey(orderModal.order.bannerCode, orderModal.order.orderId)] ?? (moddoProbe.done ? "unavailable" : null)}
          waiting={!moddoProbe.byOrder[moddoKey(orderModal.order.bannerCode, orderModal.order.orderId)] && !moddoProbe.done}
          onClose={() => setOrderModal(null)}
        />
      )}
      {lookupJsonOpen && lookupReconciled && (
        <OrderJsonPopup
          item={lookupReconciled}
          moddo={
            moddoProbe.byOrder[moddoKey(lookupReconciled.order.bannerCode, lookupReconciled.order.orderId)] ??
            lookupModdo?.status ??
            null
          }
          waiting={false}
          onClose={() => setLookupJsonOpen(false)}
        />
      )}
      {lookupJsonOpen && !lookupReconciled && lookupRecord?.rawJson != null && (
        <JsonModal
          title={`HermesDb · ${lookupRecord.orderNumber}`}
          subtitle={lookupRecord.id}
          value={lookupRecord.rawJson}
          onClose={() => setLookupJsonOpen(false)}
        />
      )}
    </div>
  );
}

function FragmentRow({
  item,
  moddo,
  moddoWaiting,
  onOpen,
  onTrace,
}: {
  item: ReconciledOrder;
  moddo: OrderStageStatus | null;
  moddoWaiting: boolean;
  onOpen: () => void;
  onTrace: () => void;
}) {
  return (
    <tr className="cursor-pointer hover:bg-zinc-50" onClick={onOpen}>
      <td className="px-4 py-4">
        <div className="flex items-center gap-2 font-bold text-zinc-950">
          {item.order.orderId}
          <ChevronDown className="h-4 w-4 -rotate-90 text-zinc-400" />
        </div>
        <span className="text-xs text-zinc-400">{item.order.bannerCode}</span>
        <p className="mt-1 text-[11px] font-semibold text-emerald-700">Ver JSON en popup</p>
        <button type="button" aria-haspopup="dialog" onClick={event => { event.stopPropagation(); onTrace(); }} className={`mt-2 rounded-lg border border-emerald-700 bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-950 ${TRACE_BUTTON_INTERACTION}`}>Trazabilidad Excel</button>
      </td>
      <td className="whitespace-nowrap px-4 py-4 text-zinc-600">
        {new Date(item.order.createdAt).toLocaleString("es-CL")}
      </td>
      {stages.flatMap(([key]) => {
        const cell = (
          <td key={key} className="px-3 py-4">
            <StageBadge status={item.stages[key]} />
          </td>
        );
        if (key !== "hermes") return [cell];
        return [
          <td key="moddo" className="px-3 py-4">
            {moddoWaiting && !moddo ? (
              <span className="text-[11px] font-bold text-zinc-500">…</span>
            ) : (
              <StageBadge status={moddo ?? "unavailable"} help="Consulta en vivo a MODDO." />
            )}
          </td>,
          cell,
        ];
      })}
      <td className="px-4 py-4 text-xs font-semibold text-rose-700">
        {item.differences.length
          ? item.differences.map((diff) => differenceLabel[diff] ?? diff).join(", ")
          : "—"}
      </td>
    </tr>
  );
}
