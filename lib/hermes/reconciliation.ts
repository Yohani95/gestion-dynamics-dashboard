import "server-only";
import { getBannerConfig, getGraceMinutes } from "./config";
import { findHermesOrderRecord, loadHermesOrdersBatch } from "./database";
import {
  getDynamicsOrder,
  getFulfillmentOrder,
  getHermesOrder,
  getModdoOrderLive,
  getSatOrder,
  getVtexOrder,
  listVtexOrders,
  SourceUnavailableError,
} from "./providers";
import { isBuiltinSqlSource, loadGestionStagesBatch } from "./gestionStages";
import { hasNoStockSignal, isExcludedVtexAuditStatus, pickModdoLiveOrder, sameLines } from "./normalization";
import type {
  HermesBannerConfig,
  ModdoPresence,
  NormalizedOrder,
  OrderDifference,
  OrderStage,
  OrderStageStatus,
  ReconciledOrder,
  ReconciliationResponse,
} from "./types";
import type { HermesOrderRecord } from "./database";

const downstream: OrderStage[] = ["hermes", "sat", "dynamics", "fulfillment"];
const gestionStages: OrderStage[] = ["sat", "dynamics", "fulfillment"];

function isNotApplicable(order: NormalizedOrder) {
  return isExcludedVtexAuditStatus(order.status) || (order.status?.toLowerCase().includes("incomplete") ?? false);
}

function isWithinGrace(order: NormalizedOrder) {
  const timestamp = Date.parse(order.createdAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp < getGraceMinutes() * 60_000;
}

function compare(base: NormalizedOrder, candidate: NormalizedOrder, differences: Set<OrderDifference>) {
  if (
    base.totalGross !== null &&
    candidate.totalGross !== null &&
    Math.abs(base.totalGross - candidate.totalGross) > 1
  ) {
    differences.add("amount");
  }
  if (base.lines.length && candidate.lines.length && !sameLines(base.lines, candidate.lines)) {
    differences.add("line");
  }
  if (
    base.destination.type !== "unknown" &&
    candidate.destination.type !== "unknown" &&
    (base.destination.type !== candidate.destination.type ||
      base.destination.code !== candidate.destination.code)
  ) {
    differences.add("destination");
  }
}

function applyStage(
  stage: OrderStage,
  value: NormalizedOrder | null | undefined,
  error: unknown,
  order: NormalizedOrder,
  stages: ReconciledOrder["stages"],
  sources: ReconciledOrder["sources"],
  differences: Set<OrderDifference>,
  warnings: Set<string>,
) {
  if (error) {
    stages[stage] = "unavailable";
    warnings.add(error instanceof Error ? error.message : `${stage} no disponible.`);
    return;
  }
  if (value) {
    stages[stage] = "present";
    sources[stage] = value;
    compare(order, value, differences);
    return;
  }
  if (isNotApplicable(order)) stages[stage] = "not_applicable";
  else if (isWithinGrace(order)) stages[stage] = "pending";
  else {
    stages[stage] = "missing";
    differences.add("missing_stage");
  }
}

/** Pedidos Hermes con storeId "NO STOCK": no se esperan SAT/Dynamics/EIT → Sin stock, no etapa faltante. */
function applyNoStockRules(
  stages: ReconciledOrder["stages"],
  sources: ReconciledOrder["sources"],
  differences: Set<OrderDifference>,
) {
  if (stages.hermes !== "present" || !hasNoStockSignal(sources.hermes)) return;
  differences.add("no_stock");
  differences.delete("missing_stage");
  for (const stage of gestionStages) {
    if (stages[stage] === "missing" || stages[stage] === "pending") {
      stages[stage] = "not_applicable";
    }
  }
}

async function reconcileOne(order: NormalizedOrder, warnings: Set<string>): Promise<ReconciledOrder> {
  const config = getBannerConfig(order.bannerCode)!;
  const lookups = await Promise.allSettled([
    getHermesOrder(config, order.orderId),
    getSatOrder(config, order.orderId),
    getDynamicsOrder(config, order.orderId),
    getFulfillmentOrder(config, order.orderId),
  ]);
  const sources: ReconciledOrder["sources"] = { vtex: order };
  const stages: ReconciledOrder["stages"] = {
    vtex: "present",
    hermes: "missing",
    sat: "missing",
    dynamics: "missing",
    fulfillment: "missing",
  };
  const differences = new Set<OrderDifference>();

  downstream.forEach((stage, index) => {
    const result = lookups[index];
    applyStage(
      stage,
      result.status === "fulfilled" ? result.value : null,
      result.status === "rejected" ? result.reason : null,
      order,
      stages,
      sources,
      differences,
      warnings,
    );
  });
  applyNoStockRules(stages, sources, differences);
  return { order, stages, differences: [...differences], sources };
}

async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => run()));
  return results;
}

function resolveSource(envName: string, bannerCode: string) {
  return process.env[`${envName}_${bannerCode}`]?.trim() || process.env[envName]?.trim() || "";
}

function usesBuiltinGestion(config: HermesBannerConfig) {
  return (
    isBuiltinSqlSource(resolveSource("HERMES_SAT_ORDER_VIEW", config.bannerCode)) &&
    isBuiltinSqlSource(resolveSource("HERMES_DYNAMICS_ORDER_VIEW", config.bannerCode)) &&
    isBuiltinSqlSource(resolveSource("HERMES_FULFILLMENT_ORDER_VIEW", config.bannerCode))
  );
}

async function reconcileBannerBatch(
  config: HermesBannerConfig,
  baseOrders: NormalizedOrder[],
  from: string,
  to: string,
  warnings: Set<string>,
): Promise<ReconciledOrder[]> {
  const orderIds = baseOrders.map((order) => order.orderId);

  const [hermesResult, gestionResult] = await Promise.allSettled([
    loadHermesOrdersBatch(config, orderIds, from, to),
    loadGestionStagesBatch(config, orderIds),
  ]);

  const hermesError =
    hermesResult.status === "rejected"
      ? hermesResult.reason instanceof Error
        ? hermesResult.reason
        : new SourceUnavailableError(`HERMES ${config.bannerCode} no disponible.`)
      : null;
  const gestionError =
    gestionResult.status === "rejected"
      ? gestionResult.reason instanceof Error
        ? gestionResult.reason
        : new SourceUnavailableError(`Gestion ${config.bannerCode} no disponible.`)
      : null;

  const hermesMap = hermesResult.status === "fulfilled" ? hermesResult.value : new Map();
  const gestion =
    gestionResult.status === "fulfilled"
      ? gestionResult.value
      : {
          sat: new Map<string, NormalizedOrder>(),
          dynamics: new Map<string, NormalizedOrder>(),
          fulfillment: new Map<string, NormalizedOrder>(),
        };

  return baseOrders.map((order) => {
    const sources: ReconciledOrder["sources"] = { vtex: order };
    const stages: ReconciledOrder["stages"] = {
      vtex: "present",
      hermes: "missing",
      sat: "missing",
      dynamics: "missing",
      fulfillment: "missing",
    };
    const differences = new Set<OrderDifference>();

    applyStage(
      "hermes",
      hermesMap.get(order.orderId) ?? null,
      hermesError,
      order,
      stages,
      sources,
      differences,
      warnings,
    );
    applyStage("sat", gestion.sat.get(order.orderId) ?? null, gestionError, order, stages, sources, differences, warnings);
    applyStage(
      "dynamics",
      gestion.dynamics.get(order.orderId) ?? null,
      gestionError,
      order,
      stages,
      sources,
      differences,
      warnings,
    );
    applyStage(
      "fulfillment",
      gestion.fulfillment.get(order.orderId) ?? null,
      gestionError,
      order,
      stages,
      sources,
      differences,
      warnings,
    );

    applyNoStockRules(stages, sources, differences);
    return { order, stages, differences: [...differences], sources };
  });
}

function emptyTotals() {
  return { vtex: 0, hermes: 0, sat: 0, dynamics: 0, fulfillment: 0, differences: 0 };
}

export async function reconcileOrders(
  from: string,
  to: string,
  bannerCodes: string[],
  bounds?: { fromIso: string; toIso: string },
): Promise<ReconciliationResponse> {
  const configs = bannerCodes
    .map(getBannerConfig)
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const warnings = new Set<string>();
  const cohorts = await Promise.allSettled(
    configs.map((config) => listVtexOrders(config, from, to, bounds)),
  );
  const baseOrders: NormalizedOrder[] = [];
  cohorts.forEach((result, index) => {
    if (result.status === "fulfilled") {
      baseOrders.push(...result.value.filter((order) => !isExcludedVtexAuditStatus(order.status)));
    } else {
      warnings.add(
        result.reason instanceof Error
          ? result.reason.message
          : `VTEX ${configs[index].bannerCode} no disponible.`,
      );
    }
  });

  const byBanner = new Map<string, NormalizedOrder[]>();
  for (const order of baseOrders) {
    const list = byBanner.get(order.bannerCode) ?? [];
    list.push(order);
    byBanner.set(order.bannerCode, list);
  }

  const reconciled: ReconciledOrder[] = [];
  for (const config of configs) {
    const bannerOrders = byBanner.get(config.bannerCode) ?? [];
    if (!bannerOrders.length) continue;

    if (usesBuiltinGestion(config)) {
      reconciled.push(...(await reconcileBannerBatch(config, bannerOrders, from, to, warnings)));
      continue;
    }

    reconciled.push(...(await mapPool(bannerOrders, 6, (order) => reconcileOne(order, warnings))));
  }

  const totals = emptyTotals();
  const byDay = new Map<string, ReturnType<typeof emptyTotals>>();
  for (const item of reconciled) {
    const date = item.order.createdAt.slice(0, 10);
    const daily = byDay.get(date) ?? emptyTotals();
    for (const stage of ["vtex", ...downstream] as OrderStage[]) {
      if (item.stages[stage] === "present") {
        totals[stage] += 1;
        daily[stage] += 1;
      }
    }
    if (item.differences.length) {
      totals.differences += 1;
      daily.differences += 1;
    }
    byDay.set(date, daily);
  }

  return {
    generatedAt: new Date().toISOString(),
    from,
    to,
    banners: configs.map((item) => item.bannerCode),
    totals,
    daily: [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, dayTotals]) => ({ date, totals: dayTotals })),
    orders: reconciled.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt)),
    warnings: [...warnings],
  };
}

const MODDO_PROBE_MS = 8_000;

/** Una sola consulta en vivo por id. No recorre ids alternativos. */
export async function probeModdoStatus(banner: string, orderId: string): Promise<OrderStageStatus> {
  const config = getBannerConfig(banner);
  if (!config || !orderId.trim()) return "unavailable";
  try {
    const picked = pickModdoLiveOrder(
      await getModdoOrderLive(config, orderId.trim(), AbortSignal.timeout(MODDO_PROBE_MS)),
      config.idSite,
    );
    return picked ? "present" : "missing";
  } catch {
    return "unavailable";
  }
}

export async function probeModdoOrders(
  orders: Array<{ banner: string; orderId: string }>,
): Promise<Array<{ banner: string; orderId: string; status: OrderStageStatus }>> {
  return mapPool(orders.slice(0, 25), 5, async (order) => ({
    banner: order.banner,
    orderId: order.orderId,
    status: await probeModdoStatus(order.banner, order.orderId),
  }));
}

export async function checkOrderInModdo(bannerCode: string, orderId: string): Promise<ModdoPresence> {
  return { status: await probeModdoStatus(bannerCode, orderId), order: null };
}

function flagMissingModdo(reconciled: ReconciledOrder, status: OrderStageStatus): ReconciledOrder {
  if (status !== "missing" || reconciled.differences.includes("missing_stage")) return reconciled;
  return { ...reconciled, differences: [...reconciled.differences, "missing_stage"] };
}

/** Conciliación de un pedido puntual (misma lógica que la cohorte, incl. no_stock). */
export async function reconcileOrderById(
  bannerCode: string,
  orderId: string,
): Promise<{
  hermesDb: HermesOrderRecord | null;
  reconciled: ReconciledOrder;
  moddo: ModdoPresence;
  warnings: string[];
}> {
  const config = getBannerConfig(bannerCode);
  if (!config) throw new Error("Banner inválido.");

  const warnings = new Set<string>();
  const hermesDb =
    (await findHermesOrderRecord(orderId, config.idSite || null)) ??
    (await findHermesOrderRecord(orderId, null));

  const candidateIds = [
    ...new Set(
      [orderId, hermesDb?.orderNumber, hermesDb?.generalOrderNumber].filter(
        (value): value is string => Boolean(value && String(value).trim()),
      ),
    ),
  ];

  let vtex: NormalizedOrder | null = null;
  let vtexError: unknown = null;
  for (const id of candidateIds) {
    try {
      vtex = await getVtexOrder(config, id);
      if (vtex) {
        vtexError = null;
        break;
      }
    } catch (error) {
      vtexError = error;
    }
  }

  if (vtex) {
    const [reconciled, moddo] = await Promise.all([
      reconcileOne(vtex, warnings),
      checkOrderInModdo(config.bannerCode, vtex.orderId || orderId),
    ]);
    return {
      hermesDb,
      reconciled: flagMissingModdo(reconciled, moddo.status),
      moddo,
      warnings: [...warnings],
    };
  }

  let hermesOrder: NormalizedOrder | null = null;
  let hermesError: unknown = null;
  for (const id of candidateIds) {
    try {
      hermesOrder = await getHermesOrder(config, id);
      if (hermesOrder) {
        hermesError = null;
        break;
      }
    } catch (error) {
      hermesError = error;
    }
  }

  if (!hermesOrder) {
    throw new Error(
      hermesError instanceof Error
        ? hermesError.message
        : "Pedido no encontrado en VTEX ni en HermesDb para este banner.",
    );
  }

  const sources: ReconciledOrder["sources"] = { hermes: hermesOrder };
  const stages: ReconciledOrder["stages"] = {
    vtex: vtexError ? "unavailable" : "missing",
    hermes: "present",
    sat: "missing",
    dynamics: "missing",
    fulfillment: "missing",
  };
  if (vtexError) {
    warnings.add(
      vtexError instanceof Error ? vtexError.message : `VTEX ${config.bannerCode} no disponible.`,
    );
  }

  const differences = new Set<OrderDifference>();
  const [lookups, moddo] = await Promise.all([
    Promise.allSettled([
      getSatOrder(config, hermesOrder.orderId),
      getDynamicsOrder(config, hermesOrder.orderId),
      getFulfillmentOrder(config, hermesOrder.orderId),
    ]),
    checkOrderInModdo(config.bannerCode, hermesOrder.orderId || orderId),
  ]);
  (["sat", "dynamics", "fulfillment"] as const).forEach((stage, index) => {
    const result = lookups[index];
    applyStage(
      stage,
      result.status === "fulfilled" ? result.value : null,
      result.status === "rejected" ? result.reason : null,
      hermesOrder!,
      stages,
      sources,
      differences,
      warnings,
    );
  });
  applyNoStockRules(stages, sources, differences);

  return {
    hermesDb,
    reconciled: flagMissingModdo(
      {
        order: hermesOrder,
        stages,
        differences: [...differences],
        sources,
      },
      moddo.status,
    ),
    moddo,
    warnings: [...warnings],
  };
}
