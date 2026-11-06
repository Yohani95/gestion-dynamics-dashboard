import type {
  OrderDiagnosis,
  OrderDifference,
  OrderStageStatus,
  ReconciledOrder,
  ReconciliationResponse,
} from "./types";

const statusLabels: Record<OrderStageStatus, string> = {
  present: "Presente",
  missing: "Faltante",
  pending: "En gracia",
  not_applicable: "No aplica",
  unavailable: "Sin conexión",
};

const differenceLabels: Record<OrderDifference, string> = {
  missing_stage: "Etapa faltante",
  amount: "Monto distinto",
  line: "Líneas/SKU distintos",
  destination: "Destino distinto",
  no_stock: "Sin stock",
};

type Fill = { type: "pattern"; pattern: "solid"; fgColor: { argb: string } };

const COLORS = {
  white: "FFFFFFFF",
  titleBg: "FF18181B",
  titleFg: "FFFFFFFF",
  sectionBg: "FF27272A",
  sectionFg: "FFFFFFFF",
  headerBg: "FFE4E4E7",
  headerFg: "FF18181B",
  metaLabelBg: "FFF4F4F5",
  yellow: "FFFEF08A",
  yellowDark: "FFCA8A04",
  greenSoft: "FFDCFCE7",
  border: "FFD4D4D8",
  text: "FF18181B",
  muted: "FF52525B",
};

function fill(argb: string): Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb } };
}

function thinBorder() {
  return {
    top: { style: "thin" as const, color: { argb: COLORS.border } },
    left: { style: "thin" as const, color: { argb: COLORS.border } },
    bottom: { style: "thin" as const, color: { argb: COLORS.border } },
    right: { style: "thin" as const, color: { argb: COLORS.border } },
  };
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function pct(part: number, total: number) {
  if (!total) return "0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("es-CL");
}

function formatDateOnly(value: string | null | undefined) {
  if (!value) return "";
  return value.slice(0, 10);
}

function pickHermesOrderNumber(item: ReconciledOrder) {
  const hermes = item.sources.hermes;
  if (!hermes) return "";
  const raw = hermes.rawJson;
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    const nested =
      record.rawJson && typeof record.rawJson === "object"
        ? (record.rawJson as Record<string, unknown>)
        : record;
    const fromRaw =
      nested.orderNumber ??
      nested.OrderNumber ??
      nested.generalOrderNumber ??
      nested.GeneralOrderNumber ??
      record.OrderNumber ??
      record.GeneralOrderNumber;
    if (typeof fromRaw === "string" || typeof fromRaw === "number") return String(fromRaw);
  }
  return hermes.orderGroup || hermes.orderId || "";
}

function pickStoreId(item: ReconciledOrder) {
  const hermes = item.sources.hermes;
  if (!hermes) return item.order.destination.code ?? "";
  if (hermes.destination.code) return hermes.destination.code;
  const walk = (value: unknown, depth = 0): string | null => {
    if (value == null || depth > 6) return null;
    if (Array.isArray(value)) {
      for (const itemValue of value) {
        const found = walk(itemValue, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const storeId = record.storeId ?? record.StoreId;
    if (typeof storeId === "string" && storeId.trim()) return storeId.trim();
    for (const nested of Object.values(record)) {
      const found = walk(nested, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return walk(hermes.rawJson) ?? "";
}

function countByDifference(orders: ReconciledOrder[], key: OrderDifference) {
  return orders.filter((item) => item.differences.includes(key)).length;
}

function styleRange(
  sheet: import("exceljs").Worksheet,
  row: number,
  fromCol: number,
  toCol: number,
  opts: {
    fill?: Fill;
    font?: Partial<import("exceljs").Font>;
    align?: Partial<import("exceljs").Alignment>;
    border?: boolean;
  },
) {
  for (let col = fromCol; col <= toCol; col += 1) {
    const cell = sheet.getCell(row, col);
    if (opts.fill) cell.fill = opts.fill;
    if (opts.font) cell.font = { ...cell.font, ...opts.font };
    if (opts.align) cell.alignment = { ...cell.alignment, ...opts.align };
    if (opts.border) cell.border = thinBorder();
    if (!cell.fill) cell.fill = fill(COLORS.white);
  }
}

export async function downloadHermesReconciliationExcel(options: {
  data: ReconciliationResponse;
  banner: string;
  from: string;
  to: string;
  differenceFilter: string;
  filteredOrders: ReconciledOrder[];
}) {
  const { data, banner, from, to, differenceFilter, filteredOrders } = options;
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gestion Dynamics Dashboard";
  workbook.created = new Date();

  const cohort = data.orders;
  const total = cohort.length;
  const generatedAt = new Date().toLocaleString("es-CL");
  const filterLabel =
    differenceFilter === "all"
      ? "Sin filtro (toda la cohorte)"
      : differenceLabels[differenceFilter as OrderDifference] ?? differenceFilter;

  const noStock = countByDifference(cohort, "no_stock");
  const missingStage = countByDifference(cohort, "missing_stage");
  const amount = countByDifference(cohort, "amount");
  const line = countByDifference(cohort, "line");
  const destination = countByDifference(cohort, "destination");
  const okOrders = cohort.filter((item) => item.differences.length === 0).length;

  const resumen = workbook.addWorksheet("1. Resumen", {
    properties: { defaultColWidth: 18, tabColor: { argb: "FF18181B" } },
    views: [{ showGridLines: false }],
  });
  resumen.columns = [
    { width: 52 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
  ];

  // Fondo blanco general (filas usadas)
  const paintWhite = (row: number, cols = 7) => {
    styleRange(resumen, row, 1, cols, { fill: fill(COLORS.white) });
  };

  resumen.mergeCells(1, 1, 1, 7);
  resumen.getCell(1, 1).value = "AUDITORÍA OPERATIVA VTEX ↔ HERMES";
  styleRange(resumen, 1, 1, 7, {
    fill: fill(COLORS.titleBg),
    font: { bold: true, size: 16, color: { argb: COLORS.titleFg }, name: "Calibri" },
    align: { vertical: "middle", horizontal: "left" },
  });
  resumen.getRow(1).height = 28;

  resumen.mergeCells(2, 1, 2, 7);
  resumen.getCell(2, 1).value = "Dashboard Gestión Dynamics · Informe de conciliación";
  styleRange(resumen, 2, 1, 7, {
    fill: fill(COLORS.sectionBg),
    font: { size: 11, color: { argb: "FFE4E4E7" }, name: "Calibri" },
    align: { vertical: "middle" },
  });
  resumen.getRow(2).height = 20;

  paintWhite(3);
  let row = 4;

  const writeMeta = (label: string, value: string) => {
    resumen.getCell(row, 1).value = label;
    resumen.getCell(row, 2).value = value;
    resumen.mergeCells(row, 2, row, 4);
    styleRange(resumen, row, 1, 1, {
      fill: fill(COLORS.metaLabelBg),
      font: { bold: true, color: { argb: COLORS.text }, size: 10 },
      border: true,
      align: { vertical: "middle" },
    });
    styleRange(resumen, row, 2, 4, {
      fill: fill(COLORS.white),
      font: { color: { argb: COLORS.text }, size: 10 },
      border: true,
      align: { vertical: "middle" },
    });
    styleRange(resumen, row, 5, 7, { fill: fill(COLORS.white) });
    row += 1;
  };

  writeMeta("Generado", generatedAt);
  writeMeta("Período desde", from);
  writeMeta("Período hasta", to);
  writeMeta("Banner", banner);
  writeMeta("Filtro aplicado al detalle", filterLabel);
  writeMeta("Filas en hoja Detalle", String(filteredOrders.length));

  paintWhite(row);
  row += 1;

  const writeSectionTitle = (title: string) => {
    resumen.mergeCells(row, 1, row, 7);
    resumen.getCell(row, 1).value = title;
    styleRange(resumen, row, 1, 7, {
      fill: fill(COLORS.sectionBg),
      font: { bold: true, color: { argb: COLORS.sectionFg }, size: 11 },
      align: { vertical: "middle" },
      border: true,
    });
    resumen.getRow(row).height = 22;
    row += 1;
  };

  const writeTableHeader = (headers: string[]) => {
    headers.forEach((header, index) => {
      resumen.getCell(row, index + 1).value = header;
    });
    styleRange(resumen, row, 1, Math.max(headers.length, 3), {
      fill: fill(COLORS.headerBg),
      font: { bold: true, color: { argb: COLORS.headerFg }, size: 10 },
      border: true,
      align: { vertical: "middle" },
    });
    if (headers.length < 7) styleRange(resumen, row, headers.length + 1, 7, { fill: fill(COLORS.white) });
    row += 1;
  };

  const writeKpiRow = (
    label: string,
    value: number | string,
    percent: string,
    highlight?: "yellow" | "green" | null,
  ) => {
    resumen.getCell(row, 1).value = label;
    resumen.getCell(row, 2).value = value;
    resumen.getCell(row, 3).value = percent;
    const bg =
      highlight === "yellow"
        ? COLORS.yellow
        : highlight === "green"
          ? COLORS.greenSoft
          : COLORS.white;
    const fontColor = highlight === "yellow" ? COLORS.yellowDark : COLORS.text;
    styleRange(resumen, row, 1, 3, {
      fill: fill(bg),
      font: {
        bold: Boolean(highlight),
        color: { argb: fontColor },
        size: 10,
      },
      border: true,
      align: { vertical: "middle" },
    });
    styleRange(resumen, row, 4, 7, { fill: fill(COLORS.white) });
    row += 1;
  };

  writeSectionTitle("1) COHORTE Y ETAPAS");
  writeTableHeader(["Indicador", "Cantidad", "% cohorte"]);
  writeKpiRow("Pedidos en cohorte (sin canceled / payment-pending)", total, "100%");
  writeKpiRow("Presentes en VTEX", data.totals.vtex, pct(data.totals.vtex, total));
  writeKpiRow("Presentes en HERMES DB", data.totals.hermes, pct(data.totals.hermes, total));
  writeKpiRow("Presentes en SAT", data.totals.sat, pct(data.totals.sat, total));
  writeKpiRow("Presentes en Dynamics", data.totals.dynamics, pct(data.totals.dynamics, total));
  writeKpiRow("Presentes en EIT / tienda", data.totals.fulfillment, pct(data.totals.fulfillment, total));
  writeKpiRow(
    "Pedidos con alguna diferencia",
    data.totals.differences,
    pct(data.totals.differences, total),
    data.totals.differences > 0 ? "yellow" : null,
  );

  paintWhite(row);
  row += 1;

  writeSectionTitle("2) DIFERENCIAS / HALLAZGOS");
  writeTableHeader(["Indicador", "Cantidad", "% cohorte"]);
  writeKpiRow("Sin diferencias (OK)", okOrders, pct(okOrders, total), "green");
  writeKpiRow("Sin stock (storeId NO STOCK)", noStock, pct(noStock, total), "yellow");
  writeKpiRow("Etapa faltante", missingStage, pct(missingStage, total), "yellow");
  writeKpiRow("Monto distinto", amount, pct(amount, total));
  writeKpiRow("Líneas / SKU distintos", line, pct(line, total));
  writeKpiRow("Destino distinto", destination, pct(destination, total));

  paintWhite(row);
  row += 1;

  writeSectionTitle("3) DESGLOSE DIARIO");
  writeTableHeader([
    "Fecha",
    "VTEX",
    "HERMES DB",
    "SAT",
    "Dynamics",
    "EIT/tienda",
    "Con diferencias",
  ]);
  for (const day of data.daily) {
    const values = [
      day.date,
      day.totals.vtex,
      day.totals.hermes,
      day.totals.sat,
      day.totals.dynamics,
      day.totals.fulfillment,
      day.totals.differences,
    ];
    values.forEach((value, index) => {
      resumen.getCell(row, index + 1).value = value;
    });
    const dayHighlight = day.totals.differences > 0;
    styleRange(resumen, row, 1, 6, {
      fill: fill(COLORS.white),
      font: { size: 10, color: { argb: COLORS.text } },
      border: true,
    });
    styleRange(resumen, row, 7, 7, {
      fill: fill(dayHighlight ? COLORS.yellow : COLORS.white),
      font: {
        bold: dayHighlight,
        size: 10,
        color: { argb: dayHighlight ? COLORS.yellowDark : COLORS.text },
      },
      border: true,
    });
    row += 1;
  }

  paintWhite(row);
  row += 1;

  writeSectionTitle("4) NOTAS DE LECTURA");
  const notes = [
    "• Cohorte: pedidos VTEX del período, excluyendo canceled y payment-pending.",
    "• Sin stock: Hermes llegó con storeId \"NO STOCK\"; SAT/Dynamics/EIT se marcan No aplica.",
    "• Etapa faltante: pasó la gracia y falta una etapa downstream esperada.",
    "• HERMES DB = HermesDb.dbo.moddo_orders (persistido), no API MODDO en vivo.",
    "• Las filas en amarillo del resumen destacan Sin stock y Etapa faltante.",
  ];
  for (const note of notes) {
    resumen.mergeCells(row, 1, row, 7);
    resumen.getCell(row, 1).value = note;
    styleRange(resumen, row, 1, 7, {
      fill: fill(COLORS.white),
      font: { size: 9, color: { argb: COLORS.muted }, italic: true },
      align: { vertical: "middle", wrapText: true },
      border: true,
    });
    resumen.getRow(row).height = 18;
    row += 1;
  }

  if (data.warnings.length) {
    paintWhite(row);
    row += 1;
    writeSectionTitle("Advertencias de fuentes");
    for (const warning of data.warnings) {
      resumen.mergeCells(row, 1, row, 7);
      resumen.getCell(row, 1).value = warning;
      styleRange(resumen, row, 1, 7, {
        fill: fill(COLORS.yellow),
        font: { size: 9, color: { argb: COLORS.yellowDark } },
        border: true,
      });
      row += 1;
    }
  }

  // Detalle
  const detalle = workbook.addWorksheet("2. Detalle auditoria", {
    properties: { tabColor: { argb: "FFCA8A04" } },
    views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
  });

  const detailHeaders = [
    "Pedido VTEX",
    "Orden HERMES / Moddo",
    "Banner",
    "Fecha creación",
    "Estado VTEX",
    "Sin stock",
    "StoreId Hermes",
    "VTEX",
    "HERMES DB",
    "SAT",
    "Dynamics",
    "EIT / tienda",
    "Diferencias",
  ];

  detalle.columns = detailHeaders.map((header) => ({
    header,
    width: Math.min(28, Math.max(12, header.length + 2)),
    key: header,
  }));
  detalle.getRow(1).values = detailHeaders;
  styleRange(detalle, 1, 1, detailHeaders.length, {
    fill: fill(COLORS.titleBg),
    font: { bold: true, color: { argb: COLORS.titleFg }, size: 10 },
    border: true,
    align: { vertical: "middle", horizontal: "center", wrapText: true },
  });
  detalle.getRow(1).height = 24;

  filteredOrders.forEach((item, index) => {
    const excelRow = index + 2;
    const sinStock = item.differences.includes("no_stock");
    const hasMissing = item.differences.includes("missing_stage");
    const values = [
      item.order.orderId,
      pickHermesOrderNumber(item),
      item.order.bannerCode,
      formatDateTime(item.order.createdAt),
      item.order.status ?? "",
      sinStock ? "Sí" : "No",
      pickStoreId(item),
      statusLabels[item.stages.vtex],
      statusLabels[item.stages.hermes],
      statusLabels[item.stages.sat],
      statusLabels[item.stages.dynamics],
      statusLabels[item.stages.fulfillment],
      item.differences.map((diff) => differenceLabels[diff] ?? diff).join("; ") || "OK",
    ];
    values.forEach((value, colIndex) => {
      detalle.getCell(excelRow, colIndex + 1).value = value;
    });

    const rowBg = sinStock || hasMissing ? COLORS.yellow : COLORS.white;
    styleRange(detalle, excelRow, 1, detailHeaders.length, {
      fill: fill(rowBg),
      font: { size: 9, color: { argb: COLORS.text } },
      border: true,
      align: { vertical: "middle" },
    });
    if (sinStock) {
      detalle.getCell(excelRow, 6).font = {
        bold: true,
        size: 9,
        color: { argb: COLORS.yellowDark },
      };
    }
  });

  if (filteredOrders.length) {
    detalle.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: filteredOrders.length + 1, column: detailHeaders.length },
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const filename = `hermes-auditoria-${banner.toLowerCase()}-${formatDateOnly(from)}_${formatDateOnly(to)}.xlsx`;
  downloadBlob(filename, blob);
}

export async function downloadHermesOrderDiagnosisExcel(diagnosis: OrderDiagnosis) {
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gestion Dynamics Dashboard";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Diagnóstico pedido", {
    properties: { tabColor: { argb: "FFCA8A04" } },
    views: [{ state: "frozen", ySplit: 5, showGridLines: false }],
  });
  sheet.columns = [
    { width: 18 },
    { width: 24 },
    { width: 22 },
    { width: 20 },
    { width: 18 },
    { width: 32 },
    { width: 18 },
    { width: 48 },
    { width: 70 },
  ];

  sheet.mergeCells(1, 1, 1, 9);
  sheet.getCell(1, 1).value = `DIAGNÓSTICO HERMES · ${diagnosis.orderId}`;
  styleRange(sheet, 1, 1, 9, {
    fill: fill(COLORS.titleBg),
    font: { bold: true, color: { argb: COLORS.titleFg }, size: 15 },
    align: { vertical: "middle" },
  });
  sheet.getRow(1).height = 28;

  sheet.mergeCells(2, 1, 2, 9);
  sheet.getCell(2, 1).value =
    `${diagnosis.bannerCode} · ${diagnosis.title} · confianza ${diagnosis.confidence}`;
  styleRange(sheet, 2, 1, 9, {
    fill: fill(COLORS.sectionBg),
    font: { bold: true, color: { argb: COLORS.sectionFg }, size: 10 },
    align: { vertical: "middle", wrapText: true },
  });

  sheet.mergeCells(3, 1, 3, 9);
  sheet.getCell(3, 1).value = `Acción: ${diagnosis.action} · Responsable: ${diagnosis.owner}`;
  styleRange(sheet, 3, 1, 9, {
    fill: fill(COLORS.yellow),
    font: { bold: true, color: { argb: COLORS.yellowDark }, size: 10 },
    align: { vertical: "middle", wrapText: true },
    border: true,
  });
  sheet.getRow(3).height = 30;

  const headers = [
    "Pedido VTEX",
    "SKU VTEX",
    "SKU / RefId",
    "EAN",
    "Talla",
    "Causa",
    "Confianza",
    "Acción / responsable",
    "Evidencia",
  ];
  sheet.getRow(5).values = headers;
  styleRange(sheet, 5, 1, headers.length, {
    fill: fill(COLORS.titleBg),
    font: { bold: true, color: { argb: COLORS.titleFg }, size: 10 },
    border: true,
    align: { vertical: "middle", horizontal: "center", wrapText: true },
  });

  const rows = diagnosis.lines.length
    ? diagnosis.lines
    : [
        {
          skuId: null,
          sku: "",
          ean: null,
          size: null,
          title: diagnosis.title,
          confidence: diagnosis.confidence,
          action: diagnosis.action,
          owner: diagnosis.owner,
          evidence: diagnosis.evidence,
        },
      ];

  rows.forEach((line, index) => {
    const rowNumber = index + 6;
    sheet.getRow(rowNumber).values = [
      diagnosis.orderId,
      line.skuId ?? "",
      line.sku,
      line.ean ?? "",
      line.size ?? "",
      line.title,
      line.confidence,
      `${line.action} · ${line.owner}`,
      line.evidence
        .map((item) => `${item.source}: ${item.summary}${item.detail ? ` (${item.detail})` : ""}`)
        .join("\n"),
    ];
    styleRange(sheet, rowNumber, 1, headers.length, {
      fill: fill(index % 2 === 0 ? COLORS.white : COLORS.metaLabelBg),
      font: { size: 9, color: { argb: COLORS.text } },
      border: true,
      align: { vertical: "top", wrapText: true },
    });
    sheet.getRow(rowNumber).height = 54;
  });

  sheet.autoFilter = {
    from: { row: 5, column: 1 },
    to: { row: 5 + rows.length, column: headers.length },
  };

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  downloadBlob(
    `hermes-diagnostico-${diagnosis.bannerCode.toLowerCase()}-${diagnosis.orderId}.xlsx`,
    blob,
  );
}
