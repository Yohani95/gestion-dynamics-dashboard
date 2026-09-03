import type { NormalizedOrder } from "./types";

type AnyRecord = Record<string, unknown>;

export function asRecord(value: unknown): AnyRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : {};
}

export function pick(record: AnyRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    const entry = Object.entries(record).find(([name]) => name.toLowerCase() === key.toLowerCase());
    if (entry && entry[1] !== undefined && entry[1] !== null) return entry[1];
  }
  return null;
}

export function textValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return null;
}

export function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const number = Number(value.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

export function normalizeSku(value: string) {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

function normalizeLines(raw: unknown): NormalizedOrder["lines"] {
  if (!Array.isArray(raw)) return [];
  const grouped = new Map<string, { sku: string; ean: string | null; quantity: number }>();
  for (const value of raw) {
    const row = asRecord(value);
    const sku = textValue(pick(row, "sku", "id", "refId", "referenceId", "codigo", "codigoArticulo"));
    if (!sku) continue;
    const normalizedSku = normalizeSku(sku);
    const ean = textValue(pick(row, "ean", "barcode", "codigoBarra", "codigo_barra"));
    const quantity = numberValue(pick(row, "quantity", "cantidad", "qty")) ?? 0;
    const current = grouped.get(normalizedSku);
    grouped.set(normalizedSku, { sku: normalizedSku, ean: ean ?? current?.ean ?? null, quantity: quantity + (current?.quantity ?? 0) });
  }
  return [...grouped.values()].sort((a, b) => a.sku.localeCompare(b.sku));
}

function normalizeDestination(raw: AnyRecord, policy: "eit" | "store" | "auto") {
  const explicitType = textValue(pick(raw, "destinationType", "tipoDestino"))?.toLowerCase();
  const code = textValue(pick(raw, "storeDeliveryId", "storeOriginId", "storeId", "warehouseId", "destinationCode", "codigoTienda"));
  if (explicitType === "eit" || policy === "eit") return { type: "eit" as const, code };
  if (explicitType === "store" || policy === "store" || code) return { type: "store" as const, code };
  return { type: "unknown" as const, code: null };
}

export function normalizeOrder(
  payload: unknown,
  bannerCode: string,
  policy: "eit" | "store" | "auto",
  fallbackOrderId?: string,
): NormalizedOrder {
  const envelope = asRecord(payload);
  const raw = asRecord(pick(envelope, "rawJson") ?? payload);
  const orderId = textValue(pick(raw, "orderId", "orderNumber", "originalOrderNumber", "numeroPedido", "pedido"))
    ?? textValue(pick(envelope, "orderNumber"))
    ?? fallbackOrderId
    ?? "";
  const totals = pick(raw, "totals");
  const totalFromArray = Array.isArray(totals)
    ? totals.reduce((sum, item) => sum + (numberValue(pick(asRecord(item), "value")) ?? 0), 0)
    : null;
  const amount = numberValue(pick(raw, "value", "amount", "total", "totalGross", "montoTotal"))
    ?? numberValue(pick(envelope, "amount"))
    ?? (totalFromArray === null ? null : totalFromArray / 100);
  return {
    bannerCode,
    orderId,
    orderGroup: textValue(pick(raw, "orderGroup", "generalOrderNumber", "numeroGeneral")) ?? textValue(pick(envelope, "generalOrderNumber")),
    createdAt: textValue(pick(raw, "creationDate", "createdAt", "orderDate", "fecha")) ?? textValue(pick(envelope, "orderDateUtc")) ?? new Date(0).toISOString(),
    status: textValue(pick(raw, "status", "statusDescription", "estado")) ?? textValue(pick(envelope, "status")),
    totalGross: amount,
    lines: normalizeLines(pick(raw, "items", "lines", "detalle", "productos")),
    destination: normalizeDestination(raw, policy),
    rawJson: payload,
  };
}

export function sameLines(left: NormalizedOrder["lines"], right: NormalizedOrder["lines"]) {
  if (left.length !== right.length) return false;
  return left.every((line, index) => line.sku === right[index]?.sku && line.quantity === right[index]?.quantity);
}
