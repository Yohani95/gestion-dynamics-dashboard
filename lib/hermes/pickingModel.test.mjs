import test from "node:test";
import assert from "node:assert/strict";
import { pickingMinutes, summarizePicking } from "./pickingModel.ts";

const fact = (orderId, store, overrides = {}) => ({ orderId, store, banner: "THELINE", bannerLabel: "The Line", status: "Preparando", decision: "A", acceptMinutes: 10, rejectMinutes: null, pickupMinutes: null, hasLineReject: false, ...overrides });

test("pedido repartido cuenta una vez globalmente y una por tienda de preparación", () => {
  const result = summarizePicking([fact("1", "Parque Arauco"), fact("1", "Vespucio"), fact("1", "Vespucio"), fact("2", "Ecommerce")]);
  assert.equal(result.totals.orders, 2);
  assert.equal(result.totals.acceptCount, 2);
  assert.deepEqual(result.statuses, [{ status: "Preparando", count: 2 }]);
  assert.equal(result.stores.length, 3);
  assert.equal(result.stores.find(row => row.store === "Vespucio").orders, 1);
});

test("rechazo parcial pertenece a la tienda de la línea rechazada", () => {
  const result = summarizePicking([fact("1", "Parque Arauco", { hasLineReject: true }), fact("1", "Vespucio")]);
  assert.equal(result.totals.partial, 1);
  assert.equal(result.stores.find(row => row.store === "Parque Arauco").partial, 1);
  assert.equal(result.stores.find(row => row.store === "Vespucio").partial, 0);
});

test("tiendas y banners no se mezclan; una tienda sin preparación no se inventa", () => {
  const result = summarizePicking([fact("1", "Sin tienda de preparación"), fact("1", "Ecommerce", { banner: "HIT", bannerLabel: "HIT" })]);
  assert.equal(result.totals.orders, 2);
  assert.deepEqual(result.stores.map(row => row.store).sort(), ["Ecommerce", "Sin tienda de preparación"]);
});

test("horas ausentes no se cuentan como cero ni reducen la mediana", () => {
  assert.equal(pickingMinutes(null), null);
  assert.equal(pickingMinutes(undefined), null);
  assert.equal(pickingMinutes(""), null);
  assert.equal(pickingMinutes(0), 0);
  assert.equal(pickingMinutes(-1), null);
  const result = summarizePicking([fact("1", "A", { acceptMinutes: null }), fact("2", "A", { acceptMinutes: 30 })]);
  assert.equal(result.totals.acceptMedianMinutes, 30);
  assert.equal(result.totals.acceptCount, 1);
  assert.equal(result.totals.pickupMedianMinutes, null);
});

test("rango vacío conserva totales y tiempos sin datos", () => {
  const result = summarizePicking([]);
  assert.equal(result.totals.orders, 0);
  assert.equal(result.totals.acceptMedianMinutes, null);
  assert.deepEqual(result.stores, []);
  assert.deepEqual(result.statuses, []);
});
