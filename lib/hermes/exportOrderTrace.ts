import type { OrderTrace, StockSnapshot, TraceStockDisplay } from "./traceTypes";
import { TRACE_SUMMARY_HEADERS } from "./traceTypes";
import { shipmentTicketLabel, traceStockDisplays } from "./traceModel";

function stock(snapshot: StockSnapshot): number | string {
  return snapshot.event ? snapshot.event.unlimited ? "Ilimitado" : snapshot.event.stock ?? "Sin cantidad" : snapshot.message || "Sin registro previo";
}
/** Excel stores a wall clock, not a timezone; write Santiago explicitly. */
function localDate(iso: string | null): Date | null {
  if (!iso) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map(p => [p.type, p.value]));
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)));
}

function evidenceCell(value: TraceStockDisplay) {
  const at = value.at ? new Date(value.at).toLocaleString("es-CL", { timeZone: "America/Santiago", hour12: false }) : "";
  return [value.value ?? "—", value.label, at].filter(part => part !== "").join("\n");
}

export async function downloadOrderTrace(trace: OrderTrace) {
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet("Hoja1");
  const head = summary.addRow(TRACE_SUMMARY_HEADERS);
  for (const line of trace.lines) { const stocks = traceStockDisplays(line); summary.addRow([
    line.sku, evidenceCell(stocks.upstream), evidenceCell(stocks.hermes), stock(line.vtex),
    localDate(line.vtex.event?.at || null) || "Sin registro",
    localDate(stocks.hermes.at) || "Sin registro", localDate(trace.invoice.registeredAt) || "Sin registro", localDate(trace.eit.sentAt) || "Sin registro", shipmentTicketLabel(trace.eit, trace.delivery.guides),
  ]); }
  trace.lines.forEach((line, index) => {
    summary.getCell(index + 2, 1).note = `EAN: ${line.ean || "—"}\nCantidad: ${line.quantity}\nPreparación: ${line.preparationStore || "Sin registro"}\nDestino: ${trace.delivery.destinationStore || "Sin registro"}\nMODDO: ${line.moddoWarehouse || "—"} / VTEX: ${line.vtexWarehouse || "—"}${line.vtexRef ? `\nReferencia VTEX: ${line.vtexRef}` : ""}`;
    const stocks = traceStockDisplays(line);
    summary.getCell(index + 2, 2).note = stocks.upstream.detail;
    summary.getCell(index + 2, 3).note = stocks.hermes.detail;
    if (trace.eit.message) summary.getCell(index + 2, 9).note = trace.eit.message;
  });
  summary.views = [{ state: "frozen", ySplit: head.number, xSplit: 1 }];
  summary.autoFilter = { from: { row: head.number, column: 1 }, to: { row: summary.rowCount, column: TRACE_SUMMARY_HEADERS.length } };
  for (const source of ["MODDO", "VTEX"] as const) {
    const sheet = workbook.addWorksheet(source === "MODDO" ? "Kardex MODDO" : "Historial VTEX");
    sheet.addRow(["Fecha/hora Chile", "SKU ERP", "Referencia VTEX", "EAN", "Bodega", "Stock anterior", "Stock posterior", "Ilimitado", "Movimiento", "Anterior a compra"]);
    for (const line of trace.lines) for (const event of line.events.filter(e => e.source === source)) sheet.addRow([localDate(event.at), line.sku, line.vtexRef, event.ean, event.warehouse, event.stockBefore, event.stock, event.unlimited, event.kind, trace.referenceAt ? Date.parse(event.at) <= Date.parse(trace.referenceAt) : null]);
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = { from: "A1", to: `J${sheet.rowCount}` };
    sheet.addRow([]);
    sheet.addRow(["Compra de referencia", localDate(trace.referenceAt), trace.referenceSource]);
    sheet.addRow(["Criterio", "Último movimiento anterior a la compra, por EAN y bodega. Fechas America/Santiago. No se sustituyen datos ausentes por cero."]);
    sheet.addRow(["Fuente", source === "MODDO" ? "Stock EIT / MODDO prioriza el corte de stock disponible EIT (ENEA); sin corte utiliza el kardex MODDO como referencia. Stock Hermes prioriza el payload enviado; sin envío utiliza MODDO como referencia. La fuente se indica en cada celda." : "VTEX: productHistory/changelogHistory; cantidad posterior al cambio, sin reconstruir reservas."]);
    for (const warning of trace.warnings) sheet.addRow(["Observación", warning]);
  }
  for (const sheet of workbook.worksheets) {
    sheet.columns.forEach((column, index) => { column.width = sheet === summary ? index === 0 ? 24 : index < 4 ? 15 : 21 : 25; });
    sheet.eachRow(row => { row.height = sheet === summary && row.number > 1 ? 60 : 30; row.eachCell((cell, col) => { cell.font = { size: 10, color: { argb: "FF18181B" } }; cell.alignment = { vertical: "middle", wrapText: true }; if (cell.value instanceof Date) cell.numFmt = "dd/mm/yyyy hh:mm:ss"; if (sheet === summary) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: col === 1 ? "FFFFFCE8" : "FFECFDF5" } }; }); });
    const header = sheet.getRow(sheet === summary ? head.number : 1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF18181B" } };
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `trazabilidad-${trace.banner}-${trace.requestedId.replace(/[^a-z0-9_.-]/gi, "_")}.xlsx`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
