import test from "node:test";
import assert from "node:assert/strict";
import { snapshotBefore, matchTraceLine, traceNumber, traceIso, chileWallToIso, buildEitTrace, buildDeliveryGuides, shipmentTicketLabel, traceStockDisplays } from "./traceModel.ts";

const event = (at, stock, kind = "venta", warehouse = "49", ean = "00123") => ({ source: "MODDO", at, stock, stockBefore: null, kind, warehouse, ean, unlimited: false });
const missingStock = { status: "missing", event: null, message: "Sin registro previo" };
test("EIT es la fuente primaria y Hermes muestra el envío guardado aunque no exista kardex", () => {
  const values = traceStockDisplays({ eitStock: { stock: 2, at: "2026-11-25T13:50:00Z", backedUpAt: "2026-11-26T13:50:00Z", warehouse: "ENEA (CD01)", owner: "LIN" }, moddoSync: missingStock, moddo: missingStock, sent: { stock: 7, at: "2026-11-25T14:00:00Z", httpStatus: 200 } });
  assert.equal(values.upstream.value, 2);
  assert.match(values.upstream.label, /EIT/);
  assert.equal(values.hermes.value, 7);
  assert.equal(values.hermes.at, "2026-11-25T14:00:00Z");
  assert.match(values.hermes.label, /Hermes.*enviado/);
});
test("sin corte EIT usa MODDO como referencia sin declararlo stock EIT confirmado", () => {
  const moddo = { status: "available", event: event("2026-11-25T13:00:00Z", 3), message: null };
  const values = traceStockDisplays({ eitStock: null, moddoSync: missingStock, moddo, sent: null });
  assert.equal(values.upstream.value, 3);
  assert.match(values.upstream.label, /MODDO.*referencia/);
  assert.match(values.upstream.detail, /no es una captura EIT/);
  assert.equal(values.hermes.value, 3);
  assert.match(values.hermes.detail, /Sin envío Hermes guardado/);
});
test("cero real EIT y cero enviado tienen prioridad; la ausencia sigue sin convertirse en cero", () => {
  const values = traceStockDisplays({ eitStock: { stock: 0, at: "2026-11-25T13:50:00Z", backedUpAt: null, warehouse: "ENEA", owner: "LIN" }, moddoSync: missingStock, moddo: missingStock, sent: { stock: 0, at: "2026-11-25T14:00:00Z", httpStatus: 200 } });
  assert.equal(values.upstream.value, 0);
  assert.equal(values.hermes.value, 0);
  const empty = traceStockDisplays({ eitStock: null, moddoSync: missingStock, moddo: missingStock, sent: null });
  assert.equal(empty.upstream.value, null);
  assert.equal(empty.hermes.value, null);
});
test("recupera guía Bluexpress del detalle y cabecera sin duplicarla ni confundirla con EIT", () => {
  const guides = buildDeliveryGuides(",9503795641", [{ Id_Delivery: "9503795641", Id_Courier: "BX" }]);
  assert.deepEqual(guides, [{ number: "9503795641", courier: "BX" }]);
  const eit = buildEitTrace({ ticket: null, sentAt: null, store: "The Line Parque arauco" });
  assert.equal(shipmentTicketLabel(eit, guides), "9503795641 (Bluexpress)");
  assert.equal(eit.ticket, null);
  assert.equal(eit.sentAt, null);
  assert.match(eit.message, /Preparación: The Line Parque arauco/);
});
test("conserva guías múltiples y ticket EIT y descarta identificadores vacíos", () => {
  const guides = buildDeliveryGuides(",0,,9503795641;9503795642", [{ Id_Delivery: "9503795642", Id_Courier: "BX" }]);
  assert.equal(guides.length, 2);
  assert.equal(new Set(guides.map(g => g.number)).size, 2);
  assert.match(shipmentTicketLabel(buildEitTrace({ ticket: 180956348, sentAt: null }), guides), /180956348 \(EIT\).*950379564/);
  assert.deepEqual(buildDeliveryGuides(null, []), []);
});
test("ticket ausente conserva el estado real de Gestión sin inventar un envío EIT", () => {
  const eit = buildEitTrace({ ticket: null, sentAt: null, state: "Preparando", store: "The Line Plaza Vespucio" });
  assert.equal(eit.status, "missing");
  assert.equal(eit.ticket, null);
  assert.match(eit.message, /Preparando.*The Line Plaza Vespucio/);
  assert.equal(buildEitTrace({ ticket: 0, sentAt: null }).ticket, null);
});
test("ticket real y fuente caída se distinguen de un ticket aún no registrado", () => {
  const eit = buildEitTrace({ ticket: 180956348, sentAt: "2026-11-12T21:02:11Z" });
  assert.equal(eit.ticket, "180956348");
  assert.equal(eit.status, "available");
  assert.equal(eit.message, null);
  const offline = buildEitTrace({ ticket: null, sentAt: null, available: false });
  assert.equal(offline.status, "unavailable");
  assert.match(offline.message, /no se pudo verificar/);
});
test("selecciona el ultimo stock por EAN y bodega sin usar movimientos posteriores", () => {
  const events = [event("2026-11-12T14:00:00Z", 1), event("2026-11-12T14:01:00Z", 9, "venta", "50"), event("2026-11-12T17:00:00Z", 0)];
  assert.equal(snapshotBefore(events, "2026-11-12T15:00:00Z", "00123", "49").event.stock, 1);
  assert.equal(snapshotBefore(events, "2026-11-12T17:00:00Z", "00123", "49").event.stock, 0);
});
test("distingue carga de stock y descuento de venta; conserva cero real", () => {
  const events = [event("2026-11-12T14:00:00Z", 1, "sincronizacion-stock-cambios-eans"), event("2026-11-12T15:00:00Z", 0)];
  assert.equal(snapshotBefore(events, "2026-11-12T16:00:00Z", "00123", "49", true).event.stock, 1);
  assert.equal(snapshotBefore(events, "2026-11-12T16:00:00Z", "00123", "49").event.stock, 0);
});
test("no convierte falta de evidencia ni fecha invalida en stock cero", () => {
  assert.equal(snapshotBefore([], "2026-11-12T16:00:00Z", "00123", "49").status, "missing");
  assert.equal(snapshotBefore([event("invalid", 1)], "invalid", "00123", "49").event, null);
  assert.equal(snapshotBefore([], null, "00123", "49").event, null);
  assert.equal(traceNumber(null), null);
  assert.equal(traceNumber(false), null);
  assert.equal(traceNumber(0), 0);
});
test("empata tallas por EAN sin aceptar un SKU que tenga otro barcode", () => {
  const lines = [{ ean: "00123", sku: "NE-TU" }, { ean: "99999", sku: "NE-OSFA" }];
  assert.equal(matchTraceLine(lines, "00123", "NE-OSFA").sku, "NE-TU");
  assert.equal(matchTraceLine(lines, "00000", "NE-OSFA"), undefined);
});
test("respeta el offset de origen de MODDO y fechas UTC", () => {
  assert.equal(traceIso("2026-11-12T15:31:14-0500"), "2026-11-12T20:31:14.000Z");
  assert.equal(traceIso("2026-11-12T17:50:47-03:00"), "2026-11-12T20:50:47.000Z");
  assert.equal(traceIso("invalid"), null);
});
test("convierte horas de Gestión con el desfase de Chile correspondiente a la fecha", () => {
  assert.equal(chileWallToIso("2026-11-12T17:50:47.263"), "2026-11-12T20:50:47.263Z");
  assert.equal(chileWallToIso("2026-06-12T17:50:47.263"), "2026-06-12T21:50:47.263Z");
  assert.equal(chileWallToIso("2026-04-04T23:30:00"), null);
  assert.equal(chileWallToIso("2026-09-06T00:30:00"), null);
});
