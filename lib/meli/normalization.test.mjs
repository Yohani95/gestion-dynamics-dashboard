import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveDisplayStatus,
  extractSku,
  normalizeMeliReturn,
  normalizeTracking,
} from "./normalization.ts";

test("normaliza tracking para busqueda por pistola", () => {
  assert.equal(normalizeTracking("  ml-123 456 "), "ML123456");
  assert.equal(normalizeTracking(null), null);
});

test("prioriza SELLER_SKU sobre seller_custom_field", () => {
  assert.deepEqual(
    extractSku({ attributes: [{ id: "SELLER_SKU", value_name: "SKU-REAL" }], seller_custom_field: "LEGACY" }),
    { sku: "SKU-REAL", source: "SELLER_SKU" },
  );
  assert.deepEqual(extractSku({ seller_custom_field: "LEGACY" }), { sku: "LEGACY", source: "SELLER_CUSTOM_FIELD" });
});

test("deriva estados operativos sin crear estados de inventario", () => {
  assert.equal(deriveDisplayStatus({ returnStatus: "opened", shipmentStatus: "shipped", tracking: "X", incomplete: false }), "En transito");
  assert.equal(deriveDisplayStatus({ returnStatus: "opened", shipmentStatus: "delivered", tracking: "X", incomplete: false }), "Entregada");
  assert.equal(deriveDisplayStatus({ returnStatus: "cancelled", shipmentStatus: null, tracking: null, incomplete: true }), "Cancelada/expirada");
});

test("normaliza una devolucion realista sin datos personales", () => {
  const value = normalizeMeliReturn({
    sellerId: "99",
    claim: { id: 10, resource: "order", resource_id: 20, status: "opened", claimed_quantity: 1, date_created: "2026-11-01T10:00:00Z" },
    detail: { problem: "Talla incorrecta" },
    returnData: { id: 30, status: "opened", shipments: [{ shipment_id: 40, status: "shipped", tracking_number: "ML-123" }] },
    order: { id: 20, order_items: [{ quantity: 1, item: { id: "MLC1", title: "Zapatilla", variation_id: 50, attributes: [{ id: "SELLER_SKU", value_name: "ZAP-42" }], variation_attributes: [{ id: "SIZE", name: "Talla", value_name: "42" }] } }] },
    shipment: { id: 40, status: "shipped" },
  });
  assert.equal(value.returnId, "30");
  assert.equal(value.trackingNormalized, "ML123");
  assert.equal(value.items[0].sku, "ZAP-42");
  assert.equal(value.items[0].variation, "Talla: 42");
  assert.equal(value.displayStatus, "En transito");
});
