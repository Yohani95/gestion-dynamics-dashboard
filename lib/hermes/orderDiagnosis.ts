import "server-only";
import { getBannerConfig } from "./config";
import {
  findHermesOrderRecord,
  findHermesProductDispatchesForDiagnosis,
  findHermesVariantsForDiagnosis,
  type HermesDispatchDiagnosisRecord,
  type HermesVariantDiagnosisRecord,
} from "./database";
import { getGestionProductDiagnosis, type GestionProductLog } from "./gestionProductDiagnosis";
import { asRecord, hasNoStockSignal, normalizeSku, pick, textValue } from "./normalization";
import {
  getModdoOrderLive,
  getVtexOrder,
  getVtexSkuByEan,
  getVtexSkuById,
  searchModdoProducts,
} from "./providers";
import type {
  DiagnosisConfidence,
  NormalizedOrder,
  OrderDiagnosis,
  OrderDiagnosisCause,
  OrderDiagnosisEvidence,
  OrderLineDiagnosis,
} from "./types";

type VtexLine = {
  skuId: string | null;
  sku: string;
  ean: string | null;
  name: string | null;
  size: string | null;
  parentCode: string | null;
};

type VtexSkuContext = {
  byId: unknown;
  byEan: unknown;
  idError: string | null;
  eanError: string | null;
};

type HermesOrderLine = {
  sku: string | null;
  ean: string | null;
  size: string | null;
  storeId: string | null;
};

const causeCopy: Record<
  OrderDiagnosisCause,
  { title: string; action: string; owner: string }
> = {
  sin_incidencia: {
    title: "Sin incidencia pendiente",
    action: "No requiere diagnóstico ni corrección.",
    owner: "Sin acción requerida",
  },
  ean_duplicado_vtex: {
    title: "EAN asociado a otro SKU o talla",
    action: "Regularizar el EAN entre VTEX y Dynamics y volver a validar el producto.",
    owner: "Catálogo VTEX / Dynamics",
  },
  sku_no_encontrado: {
    title: "SKU no encontrado en MODDO",
    action: "Revisar el mapeo/publicación del SKU y sincronizar catálogo.",
    owner: "Catálogo y mapeos",
  },
  producto_no_en_hermes: {
    title: "Producto no existe en el catálogo canónico HERMES",
    action: "Sincronizar el producto desde Dynamics y revisar sus datos obligatorios.",
    owner: "Integración HERMES",
  },
  talla_sin_mapear: {
    title: "Talla sin homologación",
    action: "Crear o corregir el mapeo de talla y sincronizar nuevamente el producto.",
    owner: "Dynamics / mapeos",
  },
  categoria_faltante_dynamics: {
    title: "Producto sin categoría en Dynamics",
    action: "Completar GPC/categorías del producto en Dynamics y volver a sincronizar.",
    owner: "Catálogo Dynamics",
  },
  polling_hermes_detenido: {
    title: "Pedido visible en MODDO pero no capturado por HERMES",
    action: "Revisar el job de polling de pedidos y su última ejecución.",
    owner: "Operación HERMES",
  },
  envio_producto_moddo_fallido: {
    title: "Falló el envío del producto hacia MODDO",
    action: "Revisar el último payload/error Product y reintentar la ejecución de catálogo.",
    owner: "Integración HERMES",
  },
  sin_stock: {
    title: "Sin stock asignable",
    action: "Validar stock por EAN y tienda; no se espera avance downstream mientras continúe NO STOCK.",
    owner: "Inventario",
  },
  sin_stock_recuperado: {
    title: "Sin stock histórico, actualmente asignado",
    action: "No requiere reproceso; confirmar que la asignación actual de MODDO sea correcta.",
    owner: "Inventario / operación",
  },
  no_identificado: {
    title: "No se identificó una causa concluyente",
    action: "Revisar la evidencia y los logs del polling/captura para ampliar la regla.",
    owner: "Soporte de integración",
  },
};

function errorMessage(value: unknown) {
  return value instanceof Error ? value.message : "Fuente no disponible.";
}

function primitiveText(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : null;
}

function findNamedValue(value: unknown, names: string[], depth = 0): string | null {
  if (!value || depth > 6) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNamedValue(item, names, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const normalizedKey = key.toLowerCase().replace(/[_\s-]/g, "");
    if (names.includes(normalizedKey)) {
      const direct = primitiveText(nested);
      if (direct) return direct;
      if (Array.isArray(nested)) {
        const first = nested.map(primitiveText).find(Boolean);
        if (first) return first;
      }
    }
    const found = findNamedValue(nested, names, depth + 1);
    if (found) return found;
  }
  return null;
}

function extractVtexLines(order: NormalizedOrder | null): VtexLine[] {
  if (!order) return [];
  const raw = asRecord(order.rawJson);
  const rawItems = pick(raw, "items", "lines");
  if (Array.isArray(rawItems)) {
    return rawItems
      .map((value) => {
        const row = asRecord(value);
        const skuId = textValue(pick(row, "id", "skuId"));
        const refId = textValue(pick(row, "refId", "referenceId", "sku"));
        return {
          skuId,
          sku: normalizeSku(refId ?? skuId ?? ""),
          ean: textValue(pick(row, "ean", "barcode")),
          name: textValue(pick(row, "name", "productName")),
          size: findNamedValue(row, ["talla", "size"]),
          parentCode: textValue(pick(row, "productRefId", "parentCode", "productId")),
        };
      })
      .filter((line) => line.sku || line.skuId || line.ean);
  }
  return order.lines.map((line) => ({
    skuId: /^\d+$/.test(line.sku) ? line.sku : null,
    sku: line.sku,
    ean: line.ean,
    name: null,
    size: null,
    parentCode: null,
  }));
}

function extractHermesOrderLines(...payloads: unknown[]): HermesOrderLine[] {
  const lines: HermesOrderLine[] = [];
  const visit = (value: unknown, depth = 0) => {
    if (value == null || depth > 8) return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    if (typeof value !== "object") return;
    const row = asRecord(value);
    const ean = textValue(pick(row, "ean", "barcode"));
    const sku = textValue(pick(row, "sku", "refId", "referenceId"));
    const storeId = textValue(pick(row, "storeId", "storeDeliveryId", "storeOriginId"));
    if ((ean || sku) && storeId) {
      lines.push({
        sku,
        ean,
        size: textValue(pick(row, "size", "talla")),
        storeId,
      });
    }
    Object.values(row).forEach((item) => visit(item, depth + 1));
  };
  payloads.forEach((payload) => visit(payload));
  return lines;
}

function findOrderLine(lines: HermesOrderLine[], line: VtexLine) {
  return lines.find(
    (item) =>
      Boolean(line.ean && item.ean === line.ean) ||
      Boolean(item.sku && normalizeSku(item.sku) === normalizeSku(line.sku)),
  );
}

const oneSizeAliases = new Set(["OS", "TU", "ONESIZE", "UNICA", "UNICO"]);

function usesEquivalentOneSize(
  vtexSku: string,
  erpSku: string,
  parentCode: string | null | undefined,
) {
  if (!parentCode) return false;
  const parent = normalizeSku(parentCode);
  const getSize = (sku: string) => {
    const normalized = normalizeSku(sku);
    const prefix = `${parent}-`;
    return normalized.startsWith(prefix)
      ? normalized.slice(prefix.length).replace(/[\s_-]+/g, "")
      : null;
  };
  const vtexSize = getSize(vtexSku);
  const erpSize = getSize(erpSku);
  return Boolean(
    vtexSize &&
    erpSize &&
    oneSizeAliases.has(vtexSize) &&
    oneSizeAliases.has(erpSize),
  );
}

function getSkuContextId(value: unknown) {
  const record = asRecord(value);
  return textValue(pick(record, "Id", "id", "SkuId", "skuId"));
}

function getSkuContextRefId(value: unknown) {
  const record = asRecord(value);
  return textValue(pick(record, "RefId", "refId", "ReferenceId", "referenceId"));
}

function getSkuContextEan(value: unknown) {
  const record = asRecord(value);
  return textValue(pick(record, "Ean", "ean"));
}

function isMeaningfulPayload(value: unknown) {
  if (value == null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("error" in record && Object.keys(record).length <= 2) return false;
    return Object.keys(record).length > 0;
  }
  return true;
}

function payloadContains(value: unknown, candidates: Array<string | null>) {
  const expected = candidates.filter((candidate): candidate is string => Boolean(candidate?.trim()));
  if (!expected.length || value == null) return false;
  const serialized =
    typeof value === "string" ? value : JSON.stringify(value);
  const upper = serialized.toUpperCase();
  return expected.some((candidate) => upper.includes(candidate.toUpperCase()));
}

function normalizeLogText(log: GestionProductLog) {
  return `${log.status} ${log.productCode ?? ""} ${log.detail}`.toLowerCase();
}

function causeFromGestionLog(log: GestionProductLog): OrderDiagnosisCause | null {
  const text = normalizeLogText(log);
  if (
    text.includes("producto sin categor") ||
    text.includes("falta(n) categoria") ||
    text.includes("falta categoria")
  ) {
    return "categoria_faltante_dynamics";
  }
  if (
    (text.includes("upc") && text.includes("otra talla")) ||
    text.includes("ean duplic") ||
    text.includes("duplicate barcode")
  ) {
    return "ean_duplicado_vtex";
  }
  if (
    text.includes("talla sin") ||
    text.includes("talla no") ||
    text.includes("cod_talla") ||
    text.includes("variant_code")
  ) {
    return "talla_sin_mapear";
  }
  return null;
}

function dispatchFailed(dispatch: HermesDispatchDiagnosisRecord) {
  const status = dispatch.status.toLowerCase();
  return (
    status.includes("fail") ||
    (dispatch.responseStatusCode != null && dispatch.responseStatusCode >= 400) ||
    Boolean(dispatch.errorCode || dispatch.errorMessage)
  );
}

function lineMatchesLog(line: VtexLine, log: GestionProductLog) {
  const text = normalizeLogText(log).toUpperCase();
  return [line.skuId, line.sku, line.ean, line.parentCode]
    .filter((value): value is string => Boolean(value))
    .some((value) => text.includes(value.toUpperCase()));
}

function lineMatchesVariant(line: VtexLine, variant: HermesVariantDiagnosisRecord) {
  const skuCandidates = [line.sku, line.skuId].filter(Boolean).map((value) => value!.toUpperCase());
  return (
    skuCandidates.includes(variant.sku.toUpperCase()) ||
    Boolean(line.ean && variant.ean === line.ean)
  );
}

function evidence(
  source: OrderDiagnosisEvidence["source"],
  status: OrderDiagnosisEvidence["status"],
  summary: string,
  detail?: string | null,
): OrderDiagnosisEvidence {
  return { source, status, summary, detail };
}

function buildLineDiagnosis(options: {
  line: VtexLine;
  skuContext: VtexSkuContext;
  variants: HermesVariantDiagnosisRecord[];
  logs: GestionProductLog[];
  mappedSizes: Set<string>;
  eanAssignments: Array<{ ean: string; sku: string }>;
  hermesDbOrderLines: HermesOrderLine[];
  moddoOrderLines: HermesOrderLine[];
  dispatches: HermesDispatchDiagnosisRecord[];
  moddoProduct: unknown;
  moddoError: string | null;
  hermesCatalogAvailable: boolean;
  gestionAvailable: boolean;
}): OrderLineDiagnosis {
  const {
    line,
    skuContext,
    variants,
    logs,
    mappedSizes,
    eanAssignments,
    hermesDbOrderLines,
    moddoOrderLines,
    dispatches,
    moddoProduct,
    moddoError,
    hermesCatalogAvailable,
    gestionAvailable,
  } = options;
  const lineEvidence: OrderDiagnosisEvidence[] = [];
  const byIdSkuId = getSkuContextId(skuContext.byId);
  const byEanSkuId = getSkuContextId(skuContext.byEan);
  const byIdRef = getSkuContextRefId(skuContext.byId);
  const byIdEan = getSkuContextEan(skuContext.byId);
  const matchingVariants = variants.filter((variant) => lineMatchesVariant(line, variant));
  const variant = matchingVariants[0] ?? null;
  const matchingLogs = logs.filter((log) => lineMatchesLog(line, log));
  const structuredLog = matchingLogs.find((log) => causeFromGestionLog(log));
  const logCause = structuredLog ? causeFromGestionLog(structuredLog) : null;
  const matchingDispatches = variant
    ? dispatches.filter((item) => item.parentCode === variant.parentCode)
    : [];
  const failedDispatch = matchingDispatches.find(dispatchFailed);
  const hermesDbLine = findOrderLine(hermesDbOrderLines, line);
  const moddoOrderLine = findOrderLine(moddoOrderLines, line);
  const effectiveOrderLine = moddoOrderLine ?? hermesDbLine;
  const dbLineHasNoStock = hermesDbLine?.storeId?.trim().toUpperCase() === "NO STOCK";
  const lineHasNoStock = effectiveOrderLine?.storeId?.trim().toUpperCase() === "NO STOCK";
  const lineHasStore = Boolean(effectiveOrderLine?.storeId && !lineHasNoStock);
  const eanAssignment = line.ean
    ? eanAssignments.find(
        (item) =>
          item.ean === line.ean &&
          normalizeSku(line.sku) !== normalizeSku(line.ean ?? "") &&
          normalizeSku(item.sku) !== normalizeSku(line.sku),
      )
    : null;
  const equivalentOneSizeAssignment = Boolean(
    eanAssignment &&
    usesEquivalentOneSize(line.sku, eanAssignment.sku, variant?.parentCode),
  );
  const conflictingEanAssignment = equivalentOneSizeAssignment ? null : eanAssignment;
  const resolvedSize =
    line.size ??
    findNamedValue(skuContext.byId, ["talla", "size"]) ??
    variant?.size ??
    effectiveOrderLine?.size ??
    null;

  if (skuContext.idError) {
    lineEvidence.push(evidence("VTEX", "unavailable", "No se pudo validar el SKU por ID.", skuContext.idError));
  } else if (skuContext.byId) {
    lineEvidence.push(
      evidence(
        "VTEX",
        "available",
        `SKU ${byIdSkuId ?? line.skuId ?? line.sku} existe en VTEX.`,
        byIdRef ? `RefId ${byIdRef}${byIdEan ? ` · EAN ${byIdEan}` : ""}` : null,
      ),
    );
  } else {
    lineEvidence.push(evidence("VTEX", "missing", `SKU ${line.skuId ?? line.sku} no fue encontrado por ID.`));
  }

  if (skuContext.eanError) {
    lineEvidence.push(evidence("VTEX", "unavailable", "No se pudo validar el EAN en VTEX.", skuContext.eanError));
  } else if (line.ean && skuContext.byEan) {
    lineEvidence.push(
      evidence(
        "VTEX",
        byIdSkuId && byEanSkuId && byIdSkuId !== byEanSkuId ? "matched" : "available",
        `EAN ${line.ean} resuelve al SKU VTEX ${byEanSkuId ?? "desconocido"}.`,
      ),
    );
  } else if (line.ean) {
    lineEvidence.push(evidence("VTEX", "missing", `EAN ${line.ean} no resolvió un SKU activo en VTEX.`));
  }

  if (variant) {
    lineEvidence.push(
      evidence(
        "HERMES_DB",
        "available",
        `Variante canónica ${variant.sku} encontrada.`,
        `${variant.parentCode} · talla ${variant.size ?? "vacía"} · categoría ${variant.categoryHomologated || "vacía"}`,
      ),
    );
  } else if (hermesCatalogAvailable) {
    lineEvidence.push(
      evidence("HERMES_DB", "missing", "No existe una variante canónica por SKU o EAN."),
    );
  } else {
    lineEvidence.push(
      evidence("HERMES_DB", "unavailable", "No se pudo consultar el catálogo canónico."),
    );
  }

  if (structuredLog) {
    lineEvidence.push(
      evidence(
        "GESTION",
        "matched",
        "Gestion registró un error de producto coincidente.",
        structuredLog.detail.slice(0, 1000),
      ),
    );
  }
  if (hermesDbLine) {
    lineEvidence.push(
      evidence(
        "HERMES_DB",
        dbLineHasNoStock ? "matched" : "available",
        dbLineHasNoStock
          ? `La línea ${hermesDbLine.ean ?? hermesDbLine.sku} quedó persistida con storeId NO STOCK.`
          : `La línea quedó persistida con tienda ${hermesDbLine.storeId}.`,
      ),
    );
  }
  if (conflictingEanAssignment) {
    lineEvidence.push(
      evidence(
        "GESTION",
        "matched",
        `El EAN ${conflictingEanAssignment.ean} ya está asignado a otra talla/SKU en el ERP.`,
        `SKU VTEX ${line.sku} · SKU ERP ${conflictingEanAssignment.sku}`,
      ),
    );
  }
  if (eanAssignment && equivalentOneSizeAssignment) {
    lineEvidence.push(
      evidence(
        "GESTION",
        "available",
        `El EAN ${eanAssignment.ean} corresponde al mismo producto; TU y OS son equivalentes de talla única.`,
        `SKU VTEX ${line.sku} · SKU ERP ${eanAssignment.sku}`,
      ),
    );
  }

  if (moddoOrderLine) {
    lineEvidence.push(
      evidence(
        "MODDO",
        "available",
        `La línea ${moddoOrderLine.ean ?? moddoOrderLine.sku} existe en el pedido MODDO consultado en vivo.`,
        moddoOrderLine.storeId ? `storeId ${moddoOrderLine.storeId}` : null,
      ),
    );
  } else if (moddoError) {
    lineEvidence.push(evidence("MODDO", "unavailable", "No se pudo buscar el producto en MODDO.", moddoError));
  } else if (isMeaningfulPayload(moddoProduct)) {
    const found = payloadContains(moddoProduct, [line.ean, line.sku, variant?.parentCode ?? null]);
    lineEvidence.push(
      evidence(
        "MODDO",
        found ? "available" : "missing",
        found ? "El producto aparece en la búsqueda MODDO." : "MODDO respondió, pero no contiene el SKU/EAN consultado.",
      ),
    );
  } else {
    lineEvidence.push(
      evidence(
        "MODDO",
        "unavailable",
        "El endpoint de búsqueda MODDO no devolvió datos; esto no confirma que el producto sea inexistente.",
      ),
    );
  }

  let cause: OrderDiagnosisCause = "no_identificado";
  let confidence: DiagnosisConfidence = "unknown";

  if (lineHasNoStock) {
    cause = "sin_stock";
    confidence = "confirmed";
  } else if (dbLineHasNoStock && moddoOrderLine) {
    cause = "sin_stock_recuperado";
    confidence = "confirmed";
  } else if (lineHasStore) {
    cause = "sin_incidencia";
    confidence = "confirmed";
  } else if (logCause) {
    cause = logCause;
    confidence = "confirmed";
  } else if (conflictingEanAssignment) {
    cause = "ean_duplicado_vtex";
    confidence = "confirmed";
  } else if (line.ean && byIdSkuId && byEanSkuId && byIdSkuId !== byEanSkuId) {
    cause = "ean_duplicado_vtex";
    confidence = "confirmed";
  } else if (!variant && hermesCatalogAvailable) {
    cause = "producto_no_en_hermes";
    confidence = "confirmed";
  } else if (failedDispatch) {
    cause = "envio_producto_moddo_fallido";
    confidence = "confirmed";
    lineEvidence.push(
      evidence(
        "HERMES_DB",
        "matched",
        `Último envío Product fallido (${failedDispatch.status}).`,
        [
          failedDispatch.errorCode,
          failedDispatch.errorMessage,
          failedDispatch.errorDetails,
          failedDispatch.responsePreview,
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 1200),
      ),
    );
  } else if (
    gestionAvailable &&
    (!resolvedSize || !mappedSizes.has(resolvedSize.toUpperCase()))
  ) {
    cause = "talla_sin_mapear";
    confidence = resolvedSize ? "confirmed" : "probable";
    lineEvidence.push(
      evidence(
        "GESTION",
        resolvedSize ? "missing" : "matched",
        resolvedSize
          ? `La talla ${resolvedSize} no aparece homologada en Ges_Parametros (tipo L).`
          : "La variante no contiene una talla utilizable.",
      ),
    );
  } else if (!payloadContains(moddoProduct, [line.ean, line.sku, variant.parentCode])) {
    cause = "sku_no_encontrado";
    confidence = moddoError ? "unknown" : "probable";
  }

  const copy = causeCopy[cause];
  const displaySku =
    line.ean && normalizeSku(line.sku) === normalizeSku(line.ean) && variant
      ? variant.sku
      : line.sku;
  return {
    skuId: line.skuId,
    sku: displaySku || byIdRef || line.skuId || "",
    ean: line.ean ?? byIdEan,
    name: line.name,
    size: resolvedSize,
    parentCode: variant?.parentCode ?? line.parentCode,
    cause,
    confidence,
    title: copy.title,
    action: copy.action,
    owner: copy.owner,
    evidence: lineEvidence,
  };
}

const causePriority: OrderDiagnosisCause[] = [
  "polling_hermes_detenido",
  "categoria_faltante_dynamics",
  "ean_duplicado_vtex",
  "talla_sin_mapear",
  "producto_no_en_hermes",
  "envio_producto_moddo_fallido",
  "sku_no_encontrado",
  "sin_stock",
  "sin_stock_recuperado",
  "no_identificado",
];

export async function diagnoseOrder(bannerCode: string, orderId: string): Promise<OrderDiagnosis> {
  const config = getBannerConfig(bannerCode);
  if (!config) throw new Error("Banner inválido.");

  const warnings: string[] = [];
  const initial = await Promise.allSettled([
    getVtexOrder(config, orderId),
    findHermesOrderRecord(orderId, config.idSite || null),
    getModdoOrderLive(config, orderId),
  ]);

  const vtexOrder = initial[0].status === "fulfilled" ? initial[0].value : null;
  const hermesRecord = initial[1].status === "fulfilled" ? initial[1].value : null;
  const moddoOrder = initial[2].status === "fulfilled" ? initial[2].value : null;
  if (initial[0].status === "rejected") warnings.push(errorMessage(initial[0].reason));
  if (initial[1].status === "rejected") warnings.push(errorMessage(initial[1].reason));
  if (initial[2].status === "rejected") warnings.push(errorMessage(initial[2].reason));

  const fallbackOrder = hermesRecord
    ? ({
        bannerCode: config.bannerCode,
        orderId: hermesRecord.orderNumber,
        orderGroup: hermesRecord.generalOrderNumber,
        createdAt: hermesRecord.orderDateUtc ?? new Date(0).toISOString(),
        status: String(hermesRecord.status),
        totalGross: hermesRecord.amount,
        lines: [],
        destination: { type: "unknown" as const, code: null },
        rawJson: hermesRecord.rawJson,
      } satisfies NormalizedOrder)
    : null;
  const lines = extractVtexLines(vtexOrder ?? fallbackOrder);
  const hermesDbOrderLines = extractHermesOrderLines(hermesRecord?.rawJson);
  const moddoOrderLines = extractHermesOrderLines(moddoOrder);

  if (hermesRecord?.status === 2) {
    const copy = causeCopy.sin_incidencia;
    return {
      generatedAt: new Date().toISOString(),
      bannerCode: config.bannerCode,
      orderId,
      cause: "sin_incidencia",
      confidence: "confirmed",
      title: copy.title,
      action: copy.action,
      owner: copy.owner,
      lines: [],
      evidence: [
        evidence(
          "VTEX",
          vtexOrder ? "available" : initial[0].status === "rejected" ? "unavailable" : "missing",
          vtexOrder ? "Pedido encontrado en VTEX." : "Pedido no disponible en VTEX.",
          initial[0].status === "rejected" ? errorMessage(initial[0].reason) : null,
        ),
        evidence(
          "HERMES_DB",
          "available",
          "Pedido finalizado en HERMES (Status 2).",
          `ExternalStatusId ${hermesRecord.externalStatusId ?? "—"} · última actualización ${hermesRecord.lastSeenAtUtc ?? "sin fecha"}`,
        ),
        evidence(
          "MODDO",
          isMeaningfulPayload(moddoOrder)
            ? "available"
            : initial[2].status === "rejected"
              ? "unavailable"
              : "missing",
          isMeaningfulPayload(moddoOrder)
            ? "Sí existe en MODDO: pedido encontrado mediante consulta en vivo."
            : "No fue necesario inferir una incidencia de producto.",
          initial[2].status === "rejected" ? errorMessage(initial[2].reason) : null,
        ),
      ],
      warnings: [...new Set(warnings)],
    };
  }

  const skuContexts = await Promise.all(
    lines.map(async (line): Promise<VtexSkuContext> => {
      const [byId, byEan] = await Promise.allSettled([
        line.skuId ? getVtexSkuById(config, line.skuId) : Promise.resolve(null),
        line.ean ? getVtexSkuByEan(config, line.ean) : Promise.resolve(null),
      ]);
      return {
        byId: byId.status === "fulfilled" ? byId.value : null,
        byEan: byEan.status === "fulfilled" ? byEan.value : null,
        idError: byId.status === "rejected" ? errorMessage(byId.reason) : null,
        eanError: byEan.status === "rejected" ? errorMessage(byEan.reason) : null,
      };
    }),
  );

  const enrichedLines = lines.map((line, index) => ({
    ...line,
    sku: line.sku || getSkuContextRefId(skuContexts[index].byId) || line.skuId || "",
    ean: line.ean || getSkuContextEan(skuContexts[index].byId),
    size: line.size ?? findNamedValue(skuContexts[index].byId, ["talla", "size"]),
  }));
  const sizes = enrichedLines.map((line) => line.size).filter((value): value is string => Boolean(value));
  const variantsResult = await Promise.allSettled([
    findHermesVariantsForDiagnosis(
      config.hermesBannerCode,
      enrichedLines.flatMap((line) => [line.sku, line.skuId ?? ""]),
      enrichedLines.map((line) => line.ean ?? ""),
    ),
  ]);
  const variants =
    variantsResult[0].status === "fulfilled" ? variantsResult[0].value : [];
  if (variantsResult[0].status === "rejected") warnings.push(errorMessage(variantsResult[0].reason));
  const keys = [
    ...enrichedLines.flatMap((line) => {
      const parts = line.sku.split("-");
      const inferredParent = parts.length > 1 ? parts.slice(0, -1).join("-") : "";
      return [line.skuId, line.sku, line.ean, line.parentCode, inferredParent];
    }),
    ...variants.flatMap((variant) => [variant.parentCode, variant.sku, variant.ean]),
  ].filter((value): value is string => Boolean(value));
  const allSizes = [
    ...sizes,
    ...variants.map((variant) => variant.size).filter((value): value is string => Boolean(value)),
  ];
  const [gestionResult, dispatchResult] = await Promise.allSettled([
    getGestionProductDiagnosis(
      config,
      keys,
      allSizes,
      enrichedLines.map((line) => line.ean ?? ""),
    ),
    findHermesProductDispatchesForDiagnosis(
      config.hermesBannerCode,
      variants.map((variant) => variant.parentCode),
    ),
  ]);
  const gestion =
    gestionResult.status === "fulfilled"
      ? gestionResult.value
      : {
          logs: [],
          mappedSizes: [],
          eanAssignments: [],
          sizeMappingsAvailable: false,
          warnings: [],
        };
  if (gestionResult.status === "rejected") warnings.push(errorMessage(gestionResult.reason));
  warnings.push(...gestion.warnings);
  const dispatches =
    dispatchResult.status === "fulfilled" ? dispatchResult.value : [];
  if (dispatchResult.status === "rejected") warnings.push(errorMessage(dispatchResult.reason));

  const moddoProducts = await Promise.all(
    enrichedLines.map(async (line) => {
      if (findOrderLine(moddoOrderLines, line)) return { value: null, error: null };
      const query = line.ean || line.sku;
      if (!query) return { value: null, error: null };
      try {
        return { value: await searchModdoProducts(config, query), error: null };
      } catch (error) {
        return { value: null, error: errorMessage(error) };
      }
    }),
  );

  const mappedSizes = new Set(gestion.mappedSizes.map((value) => value.toUpperCase()));
  const lineDiagnoses = enrichedLines.map((line, index) =>
    buildLineDiagnosis({
      line,
      skuContext: skuContexts[index],
      variants,
      logs: gestion.logs,
      mappedSizes,
      eanAssignments: gestion.eanAssignments,
      hermesDbOrderLines,
      moddoOrderLines,
      dispatches,
      moddoProduct: moddoProducts[index].value,
      moddoError: moddoProducts[index].error,
      hermesCatalogAvailable: variantsResult[0].status === "fulfilled",
      gestionAvailable:
        gestionResult.status === "fulfilled" && gestion.sizeMappingsAvailable,
    }),
  );

  const overallEvidence: OrderDiagnosisEvidence[] = [];
  overallEvidence.push(
    evidence(
      "VTEX",
      vtexOrder ? "available" : initial[0].status === "rejected" ? "unavailable" : "missing",
      vtexOrder ? "Pedido encontrado en VTEX." : "Pedido no disponible en VTEX.",
      initial[0].status === "rejected" ? errorMessage(initial[0].reason) : null,
    ),
  );
  overallEvidence.push(
    evidence(
      "HERMES_DB",
      hermesRecord ? "available" : initial[1].status === "rejected" ? "unavailable" : "missing",
      hermesRecord ? "Pedido persistido en moddo_orders." : "Pedido ausente de moddo_orders.",
      hermesRecord
        ? `Status ${hermesRecord.status} · último polling ${hermesRecord.lastPolledAtUtc ?? "sin fecha"}`
        : initial[1].status === "rejected"
          ? errorMessage(initial[1].reason)
          : null,
    ),
  );
  overallEvidence.push(
    evidence(
      "MODDO",
      isMeaningfulPayload(moddoOrder)
        ? "available"
        : initial[2].status === "rejected"
          ? "unavailable"
          : "missing",
      isMeaningfulPayload(moddoOrder)
        ? "Sí existe en MODDO: pedido encontrado mediante consulta en vivo."
        : "Pedido no encontrado mediante validación en vivo.",
      initial[2].status === "rejected" ? errorMessage(initial[2].reason) : null,
    ),
  );

  let cause: OrderDiagnosisCause;
  let confidence: DiagnosisConfidence;
  if (isMeaningfulPayload(moddoOrder) && !hermesRecord && initial[1].status === "fulfilled") {
    cause = "polling_hermes_detenido";
    confidence = "confirmed";
  } else if (
    lineDiagnoses.some((line) => line.cause === "sin_stock") ||
    (lineDiagnoses.length === 0 && (hasNoStockSignal(vtexOrder) || hasNoStockSignal(fallbackOrder)))
  ) {
    cause = "sin_stock";
    confidence = "confirmed";
  } else if (
    lineDiagnoses.length > 0 &&
    lineDiagnoses.every(
      (line) => line.cause === "sin_incidencia" || line.cause === "sin_stock_recuperado",
    )
  ) {
    cause = "sin_incidencia";
    confidence = "confirmed";
  } else {
    cause =
      causePriority.find((candidate) => lineDiagnoses.some((line) => line.cause === candidate)) ??
      "no_identificado";
    confidence =
      lineDiagnoses.find((line) => line.cause === cause)?.confidence ?? "unknown";
  }
  const copy = causeCopy[cause];

  return {
    generatedAt: new Date().toISOString(),
    bannerCode: config.bannerCode,
    orderId,
    cause,
    confidence,
    title: copy.title,
    action: copy.action,
    owner: copy.owner,
    lines: lineDiagnoses,
    evidence: overallEvidence,
    warnings: [...new Set(warnings)],
  };
}
