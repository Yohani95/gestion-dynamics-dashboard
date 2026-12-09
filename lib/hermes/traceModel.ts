import type { DeliveryGuide, EitTrace, StockEvent, StockSnapshot, TraceLine, TraceStockDisplay } from "./traceTypes";

/** Keep the provenance visible: a daily cut, a MODDO proxy and a dispatch are different evidence. */
export function traceStockDisplays(line: Pick<TraceLine, "eitStock" | "moddoSync" | "moddo" | "sent">): { upstream: TraceStockDisplay; hermes: TraceStockDisplay } {
  const event = line.moddoSync.event || line.moddo.event;
  const moddo: TraceStockDisplay = event ? {
    value: event.unlimited ? "Ilimitado" : event.stock, at: event.at, label: "MODDO · referencia",
    detail: `Estimación desde el kardex MODDO, bodega ${event.warehouse}; no es una captura EIT.`,
  } : { value: null, at: null, label: "Sin respaldo", detail: line.moddoSync.message || line.moddo.message || "Sin registro anterior a la compra." };
  const upstream: TraceStockDisplay = line.eitStock ? {
    value: line.eitStock.stock, at: line.eitStock.at, label: "EIT · corte ENEA",
    detail: `Stock disponible EIT · ${line.eitStock.warehouse} · propietario ${line.eitStock.owner}. Corte diario, no stock exacto al comprar.${line.eitStock.backedUpAt ? ` Archivado: ${line.eitStock.backedUpAt}.` : ""}`,
  } : moddo;
  const hermes: TraceStockDisplay = line.sent ? {
    value: line.sent.stock, at: line.sent.at, label: "Hermes · enviado",
    detail: `Payload de stock recibido HTTP ${line.sent.httpStatus}; no confirma publicación final en MODDO.`,
  } : { ...moddo, label: event ? "MODDO · referencia" : "Sin envío registrado", detail: event ? `Sin envío Hermes guardado; ${moddo.detail}` : "Sin envío Hermes guardado ni respaldo MODDO anterior a la compra." };
  return { upstream, hermes };
}

export function buildDeliveryGuides(header: unknown, lines: Record<string, unknown>[]): DeliveryGuide[] {
  const guides = new Map<string, DeliveryGuide>();
  function add(value: unknown, courier: unknown) {
    for (const number of (traceText(value) || "").split(/[,;\s]+/).filter(number => /^[a-z0-9-]+$/i.test(number) && /[1-9]/.test(number))) {
      const existing = guides.get(number);
      guides.set(number, { number, courier: existing?.courier || traceText(courier) });
    }
  }
  for (const line of lines) add(line.Id_Delivery, line.Id_Courier);
  add(header, null);
  return [...guides.values()];
}

export function shipmentTicketLabel(eit: EitTrace, guides: DeliveryGuide[]): string {
  const labels = guides.map(guide => `${guide.number}${guide.courier ? ` (${guide.courier === "BX" ? "Bluexpress" : guide.courier})` : " (guía)"}`);
  if (eit.ticket) labels.unshift(`${eit.ticket} (EIT)`);
  return labels.join(" · ") || (eit.status === "unavailable" ? "Sin verificar" : "Sin ticket ni guía registrados");
}

export async function traceDeadline<T>(promise: Promise<T>, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("La fuente superó el tiempo de consulta.")), ms); })]); }
  finally { clearTimeout(timer); }
}

export function traceText(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() || null : null;
}

export function traceNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function traceIso(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(typeof value === "number" ? value : String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function buildEitTrace(input: { ticket: unknown; sentAt: unknown; state?: unknown; store?: unknown; available?: boolean }): EitTrace {
  const rawTicket = traceText(input.ticket);
  const ticket = rawTicket && /^\d+$/.test(rawTicket) && Number(rawTicket) > 0 ? rawTicket : null;
  const sentAt = traceIso(input.sentAt);
  const state = traceText(input.state), store = traceText(input.store);
  if (input.available === false) return { ticket: null, sentAt: null, state, store, status: "unavailable", message: "Gestión no disponible; no se pudo verificar el ticket EIT." };
  const context = [state && `Estado: ${state}`, store && `Preparación: ${store}`].filter(Boolean).join(" · ");
  return { ticket, sentAt, state, store, status: ticket ? "available" : "missing", message: ticket ? null : `Sin ticket EIT registrado en Gestión.${context ? ` ${context}.` : ""}` };
}

/** Gestión stores Chile wall-clock values without an offset (including on older SQL Server). */
export function chileWallToIso(value: unknown): string | null {
  const text = traceText(value);
  if (!text || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)) return null;
  const wall = Date.parse(`${text}Z`);
  if (!Number.isFinite(wall)) return null;
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const represented = (time: number) => { const p = Object.fromEntries(format.formatToParts(new Date(time)).map(p => [p.type, p.value])); return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) + (wall % 1000); };
  let candidate = wall;
  for (let i = 0; i < 3; i++) candidate += wall - represented(candidate);
  // A missing hour or repeated DST hour cannot be established from this source alone.
  if (represented(candidate) !== wall || represented(candidate - 3_600_000) === wall || represented(candidate + 3_600_000) === wall) return null;
  return new Date(candidate).toISOString();
}

/** Match the barcode first: ERP OS/OSFA and VTEX TU can refer to the same item. */
export function matchTraceLine<T extends { ean: string | null; sku: string }>(lines: T[], ean: string | null, sku: string): T | undefined {
  if (ean) return lines.find((line) => line.ean === ean);
  return lines.find((line) => line.sku.trim().toUpperCase() === sku.trim().toUpperCase());
}

export function snapshotBefore(events: StockEvent[], referenceAt: string | null, ean: string | null, warehouse: string | null, syncOnly = false): StockSnapshot {
  if (!referenceAt || !Number.isFinite(Date.parse(referenceAt))) return { status: "missing", event: null, message: "Sin fecha de compra para reconstruir el stock." };
  if (!ean || !warehouse) return { status: "missing", event: null, message: "Falta EAN o bodega para consultar el historial." };
  const candidates = events.filter((e) => e.ean === ean && e.warehouse === warehouse && Number.isFinite(Date.parse(e.at)) && Date.parse(e.at) <= Date.parse(referenceAt) && (!syncOnly || e.kind.startsWith("sincronizacion-stock")));
  candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const event = candidates[0] ?? null;
  return { status: event ? "available" : "missing", event, message: event ? null : "Sin registro anterior a la compra en el historial obtenido." };
}
