"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Play, RefreshCw, RotateCcw } from "lucide-react";
import { useAdminSession } from "@/app/components/AdminSessionContext";
import { PERMISSION } from "@/lib/authTypes";
import JsonModal from "../components/JsonModal";

type Run = {
  runId: string;
  bannerCode: string;
  requestedIntegrationTypes: string;
  status: string;
  queueItemsCreated: number;
  queueItemsFailed: number;
  durationMinutes: number;
  startedAtUtc: string;
  completedAtUtc: string | null;
};

type RunDetail = {
  run: Run;
  queueItems: Array<{
    queueItemId: string;
    integrationType: string;
    status: string;
    responseStatusCode: number | null;
    payloadCount: number;
    errorCount: number;
  }>;
  errors: unknown[];
};

const fieldClass =
  "rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 outline-none ring-zinc-900/10 focus:ring-2";

export default function RunsPage() {
  const { hasPermission } = useAdminSession();
  const canOperate = hasPermission(PERMISSION.HERMES_OPERATE);
  const [runs, setRuns] = useState<Run[]>([]);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [payloads, setPayloads] = useState<unknown>(null);
  const [payloadMeta, setPayloadMeta] = useState<{ queueItemId: string; integrationType: string } | null>(
    null,
  );
  const [payloadLoading, setPayloadLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [banner, setBanner] = useState("THELINE");

  async function load() {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(`/api/hermes/runs?pageSize=50&bannerCode=${banner}`, {
        cache: "no-store",
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error);
      setRuns(json.items ?? []);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Error de consulta.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload solo al cambiar banner
  }, [banner]);

  async function openRun(runId: string) {
    const response = await fetch(`/api/hermes/runs?runId=${runId}`, { cache: "no-store" });
    const json = await response.json();
    if (response.ok) {
      setDetail(json);
      setPayloads(null);
      setPayloadMeta(null);
    } else {
      setMessage(json.error);
    }
  }

  async function openPayload(queue: RunDetail["queueItems"][number]) {
    if (!detail) return;
    setPayloadLoading(true);
    setPayloads(null);
    setPayloadMeta({ queueItemId: queue.queueItemId, integrationType: queue.integrationType });
    try {
      const response = await fetch(
        `/api/hermes/runs/${detail.run.runId}/payloads?queueItemId=${queue.queueItemId}`,
        { cache: "no-store" },
      );
      const json = await response.json();
      if (response.ok) setPayloads(json);
      else {
        setMessage(json.error);
        setPayloadMeta(null);
      }
    } finally {
      setPayloadLoading(false);
    }
  }

  async function sync() {
    if (!confirm(`¿Iniciar sincronización de productos para ${banner}?`)) return;
    const response = await fetch("/api/hermes/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bannerCode: banner, integrationTypes: [1], includeImages: true }),
    });
    const json = await response.json();
    setMessage(response.ok ? `Sincronización iniciada. runId: ${json.runId}` : json.error);
    await load();
  }

  async function retry(runId: string) {
    if (!confirm(`¿Reintentar la ejecución ${runId}?`)) return;
    const response = await fetch(`/api/hermes/runs/${runId}/retry`, { method: "POST" });
    const json = await response.json();
    setMessage(response.ok ? `Reintento creado. runId: ${json.retryRunId}` : json.error);
    await load();
  }

  return (
    <div className="space-y-5 text-zinc-900">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">
            Trazabilidad técnica
          </p>
          <h2 className="mt-1 text-2xl font-black text-zinc-950">Ejecuciones, colas y payloads</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={banner}
            onChange={(e) => setBanner(e.target.value)}
            className={fieldClass}
            aria-label="Banner"
          >
            <option>THELINE</option>
            <option>HIT</option>
            <option>ANDPAC</option>
          </select>
          <button
            type="button"
            onClick={load}
            className="rounded-xl border border-zinc-300 bg-white p-2.5 text-zinc-800 hover:bg-zinc-50"
            aria-label="Actualizar ejecuciones"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          {canOperate && (
            <button
              type="button"
              onClick={sync}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 px-4 py-2 text-sm font-bold text-white"
            >
              <Play className="h-4 w-4" />
              Sincronizar
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-950">
          {message}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start">
        <section className="flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-zinc-300 bg-white shadow-sm">
          <div className="shrink-0 border-b border-zinc-200 bg-zinc-100 px-4 py-3 text-sm font-bold text-zinc-800">
            Ejecuciones ({runs.length})
          </div>
          <div className="min-h-0 flex-1 divide-y divide-zinc-200 overflow-y-auto">
            {runs.map((run) => {
              const failed = run.status.toLowerCase().includes("fail");
              const selected = detail?.run.runId === run.runId;
              return (
                <button
                  key={run.runId}
                  type="button"
                  onClick={() => openRun(run.runId)}
                  className={`flex w-full items-center gap-3 p-4 text-left hover:bg-zinc-50 ${
                    selected ? "bg-zinc-50 ring-1 ring-inset ring-zinc-300" : ""
                  }`}
                >
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      failed ? "bg-rose-600" : "bg-emerald-600"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-zinc-950">{run.runId}</p>
                    <p className="text-xs font-medium text-zinc-600">
                      {run.requestedIntegrationTypes} ·{" "}
                      {new Date(run.startedAtUtc).toLocaleString("es-CL")}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <p className={`font-bold ${failed ? "text-rose-700" : "text-zinc-800"}`}>
                      {run.status}
                    </p>
                    <p className="font-medium text-zinc-600">
                      {run.queueItemsFailed}/{run.queueItemsCreated} fallidos
                    </p>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 -rotate-90 text-zinc-500" />
                </button>
              );
            })}
            {!runs.length && !loading && (
              <p className="p-8 text-center text-sm font-medium text-zinc-600">
                No hay ejecuciones para este banner.
              </p>
            )}
          </div>
        </section>

        <section className="max-h-[70vh] min-w-0 overflow-y-auto rounded-2xl border border-zinc-300 bg-white p-5 shadow-sm">
          {detail ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-black text-zinc-950">{detail.run.status}</p>
                  <p className="mt-1 break-all text-xs font-medium text-zinc-600">{detail.run.runId}</p>
                  <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    {detail.run.bannerCode} · {detail.run.requestedIntegrationTypes}
                  </p>
                </div>
                {canOperate && detail.run.queueItemsFailed > 0 && (
                  <button
                    type="button"
                    onClick={() => retry(detail.run.runId)}
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Reintentar
                  </button>
                )}
              </div>

              {detail.errors.length > 0 && (
                <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  La ejecución contiene {detail.errors.length} errores.
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-500">
                  Ítems de cola ({detail.queueItems.length})
                </h3>
                {detail.queueItems.map((queue) => (
                  <button
                    key={queue.queueItemId}
                    type="button"
                    onClick={() => openPayload(queue)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-300 bg-zinc-50 p-3 text-left hover:border-zinc-500 hover:bg-white"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-zinc-950">{queue.integrationType}</p>
                      <p className="truncate text-xs font-medium text-zinc-600">{queue.queueItemId}</p>
                      <p className="mt-1 text-[11px] font-semibold text-emerald-700">Ver payload en popup</p>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="font-bold text-zinc-900">{queue.status}</p>
                      <p className="font-medium text-zinc-600">
                        HTTP {queue.responseStatusCode ?? "—"} · {queue.payloadCount} payload
                        {queue.errorCount > 0 ? ` · ${queue.errorCount} err` : ""}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex min-h-64 items-center justify-center text-center text-sm font-medium text-zinc-600">
              Selecciona una ejecución para ver cola y payloads.
            </div>
          )}
        </section>
      </div>

      {(payloadLoading || payloadMeta) && (
        <JsonModal
          title={payloadMeta ? `Payload · ${payloadMeta.integrationType}` : "Payload"}
          subtitle={payloadMeta?.queueItemId}
          value={payloads}
          loading={payloadLoading}
          onClose={() => {
            setPayloads(null);
            setPayloadMeta(null);
            setPayloadLoading(false);
          }}
        />
      )}
    </div>
  );
}
