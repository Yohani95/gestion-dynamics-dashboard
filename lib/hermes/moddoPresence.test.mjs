import test from "node:test";
import assert from "node:assert/strict";
import { pickModdoLiveOrder } from "./normalization.ts";

test("reconoce un pedido MODDO del sitio pedido", () => {
  const order = { orderNumber: "N124", idSite: "1134", lines: [{ sku: "A" }] };
  assert.equal(pickModdoLiveOrder([order, { orderNumber: "N9", idSite: "1151", lines: [] }], "1134"), order);
});

test("acepta la respuesta ya filtrada por idSite aunque traiga el id del hub", () => {
  const order = { orderNumber: "N124", idSite: "1130", idSiteOriginal: "1134", lines: [] };
  assert.equal(pickModdoLiveOrder(order, "1134"), order);
});

test("no toma un arreglo de otro sitio ni un error vacío", () => {
  assert.equal(pickModdoLiveOrder([{ orderNumber: "N9", idSite: "1151", lines: [] }], "1134"), null);
  assert.equal(pickModdoLiveOrder({ error: "no encontrado" }, "1134"), null);
  assert.equal(pickModdoLiveOrder(null, "1134"), null);
  assert.equal(pickModdoLiveOrder([], "1134"), null);
});

test("desempaqueta una lista anidada", () => {
  const order = { originalOrderNumber: "1659-01", idSiteOriginal: 1134, lines: [{ ean: "1" }] };
  assert.equal(pickModdoLiveOrder({ orders: [order] }, "1134"), order);
});
