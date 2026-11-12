import type { MeliSkuSource, NormalizedMeliReturn } from "./types";

type JsonObject = Record<string, unknown>;

export function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function numberValue(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function dateValue(value: unknown): Date | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function normalizeTracking(value: string | null | undefined) {
  const normalized = (value ?? "").replace(/[\s-]+/g, "").toUpperCase();
  return normalized || null;
}

function attributesFrom(item: JsonObject) {
  const attributes = [
    ...asArray(item.variation_attributes),
    ...asArray(item.attributes),
    ...asArray(asObject(item.variation).attribute_combinations),
    ...asArray(asObject(item.variation).attributes),
  ].map(asObject);
  return attributes;
}

export function extractSku(item: JsonObject): { sku: string | null; source: MeliSkuSource } {
  const sellerSku = attributesFrom(item).find((attribute) => text(attribute.id)?.toUpperCase() === "SELLER_SKU");
  const sku = text(sellerSku?.value_name) || text(sellerSku?.value_id) || text(item.seller_sku);
  if (sku) return { sku, source: "SELLER_SKU" };
  const fallback = text(item.seller_custom_field) || text(asObject(item.variation).seller_custom_field);
  return fallback
    ? { sku: fallback, source: "SELLER_CUSTOM_FIELD" }
    : { sku: null, source: "NONE" };
}

export function extractVariation(item: JsonObject) {
  const ignored = new Set(["SELLER_SKU", "EAN", "GTIN", "UPC"]);
  const parts = attributesFrom(item)
    .filter((attribute) => !ignored.has(text(attribute.id)?.toUpperCase() ?? ""))
    .map((attribute) => {
      const name = text(attribute.name) || text(attribute.id);
      const value = text(attribute.value_name) || text(attribute.value_id);
      return name && value ? `${name}: ${value}` : value;
    })
    .filter((value): value is string => Boolean(value));
  return parts.length ? [...new Set(parts)].join(" · ") : null;
}

export function deriveDisplayStatus(input: {
  returnStatus: string | null;
  shipmentStatus: string | null;
  tracking: string | null;
  incomplete: boolean;
}) {
  const returnStatus = input.returnStatus?.toLowerCase() ?? "";
  const shipmentStatus = input.shipmentStatus?.toLowerCase() ?? "";
  if (["cancelled", "canceled", "expired"].includes(returnStatus) || ["cancelled", "canceled"].includes(shipmentStatus)) return "Cancelada/expirada";
  if (shipmentStatus === "delivered") return "Entregada";
  if (["shipped", "ready_to_ship", "handling"].includes(shipmentStatus)) return "En transito";
  if (!input.tracking) return "Sin tracking";
  if (input.incomplete) return "Con informacion incompleta";
  return "Anunciada";
}

export function normalizeMeliReturn(input: {
  sellerId: string;
  claim: unknown;
  detail: unknown;
  returnData: unknown;
  order: unknown;
  shipment: unknown;
}): NormalizedMeliReturn {
  const claim = asObject(input.claim);
  const detail = asObject(input.detail);
  const returnData = asObject(input.returnData);
  const order = asObject(input.order);
  const shipment = asObject(input.shipment);
  const returnShipments = asArray(returnData.shipments).map(asObject);
  const returnShipment = returnShipments[0] ?? {};
  const orderShipping = asObject(order.shipping);
  const orderId = text(order.id) || text(returnData.order_id) || (claim.resource === "order" ? text(claim.resource_id) : null) || "";
  const shipmentId = text(returnShipment.shipment_id) || text(returnShipment.id) || text(shipment.id) || text(orderShipping.id);
  const tracking = text(returnShipment.tracking_number) || text(returnShipment.return_tracking_number) || text(shipment.return_tracking_number) || text(shipment.tracking_number);
  const orderItems = asArray(order.order_items).map(asObject);
  const claimQuantity = numberValue(claim.claimed_quantity, 0) || null;

  const items = orderItems.map((orderItem) => {
    const item = asObject(orderItem.item);
    const sku = extractSku(item);
    return {
      itemId: text(item.id) || "SIN-ITEM",
      variationId: text(item.variation_id),
      sku: sku.sku,
      skuSource: sku.source,
      title: text(item.title) || "Producto sin titulo",
      variation: extractVariation(item),
      imageUrl: text(item.thumbnail) || text(item.picture_url),
      soldQuantity: numberValue(orderItem.quantity, 0),
      returnedQuantity: orderItems.length === 1 ? claimQuantity : null,
    };
  });

  const returnStatus = text(returnData.status);
  const shipmentStatus = text(returnShipment.status) || text(shipment.status);
  return {
    sellerId: input.sellerId,
    returnId: text(returnData.id) || text(returnData.return_id) || `claim-${text(claim.id) ?? "unknown"}`,
    claimId: text(claim.id) || "",
    orderId,
    shipmentId,
    tracking,
    trackingNormalized: normalizeTracking(tracking),
    claimStatus: text(claim.status),
    returnStatus,
    shipmentStatus,
    displayStatus: deriveDisplayStatus({
      returnStatus,
      shipmentStatus,
      tracking,
      incomplete: !orderId || items.length === 0 || items.some((item) => !item.sku),
    }),
    reason: text(detail.problem) || text(detail.description) || text(claim.reason_id),
    destination: text(returnData.destination) || text(returnShipment.destination) || text(asObject(returnData.destination).name),
    createdAt: dateValue(returnData.date_created) || dateValue(claim.date_created),
    updatedAt: dateValue(returnData.last_updated) || dateValue(claim.last_updated),
    deliveredAt: dateValue(returnShipment.date_delivered) || dateValue(shipment.date_delivered),
    items,
  };
}
