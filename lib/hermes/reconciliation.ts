import "server-only";
import { getBannerConfig, getGraceMinutes } from "./config";
import { getDynamicsOrder, getFulfillmentOrder, getHermesOrder, getSatOrder, listVtexOrders, SourceUnavailableError } from "./providers";
import { sameLines } from "./normalization";
import type { NormalizedOrder, OrderDifference, OrderStage, OrderStageStatus, ReconciledOrder, ReconciliationResponse } from "./types";

const downstream: OrderStage[] = ["hermes", "sat", "dynamics", "fulfillment"];
const terminalPatterns = ["cancel", "canceled", "cancelado", "payment-pending", "waiting-for-payment", "incomplete"];

function isNotApplicable(order: NormalizedOrder) {
  const status = order.status?.toLowerCase() ?? "";
  return terminalPatterns.some((pattern) => status.includes(pattern));
}

function isWithinGrace(order: NormalizedOrder) {
  const timestamp = Date.parse(order.createdAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp < getGraceMinutes() * 60_000;
}

function compare(base: NormalizedOrder, candidate: NormalizedOrder, differences: Set<OrderDifference>) {
  if (base.totalGross !== null && candidate.totalGross !== null && Math.abs(base.totalGross - candidate.totalGross) > 1) differences.add("amount");
  if (base.lines.length && candidate.lines.length && !sameLines(base.lines, candidate.lines)) differences.add("line");
  if (base.destination.type !== "unknown" && candidate.destination.type !== "unknown"
      && (base.destination.type !== candidate.destination.type || base.destination.code !== candidate.destination.code)) differences.add("destination");
}

async function reconcileOne(order: NormalizedOrder, warnings: Set<string>): Promise<ReconciledOrder> {
  const config = getBannerConfig(order.bannerCode)!;
  const lookups = await Promise.allSettled([
    getHermesOrder(config, order.orderId), getSatOrder(config, order.orderId),
    getDynamicsOrder(config, order.orderId), getFulfillmentOrder(config, order.orderId),
  ]);
  const sources: ReconciledOrder["sources"] = { vtex: order };
  const stages: ReconciledOrder["stages"] = { vtex: "present", hermes: "missing", sat: "missing", dynamics: "missing", fulfillment: "missing" };
  const differences = new Set<OrderDifference>();
  const skipMissing = isNotApplicable(order);
  const recent = isWithinGrace(order);

  downstream.forEach((stage, index) => {
    const result = lookups[index];
    if (result.status === "rejected") {
      stages[stage] = "unavailable";
      const message = result.reason instanceof SourceUnavailableError ? result.reason.message : `${stage} no disponible.`;
      warnings.add(message);
      return;
    }
    if (result.value) {
      stages[stage] = "present";
      sources[stage] = result.value;
      compare(order, result.value, differences);
    } else if (skipMissing) stages[stage] = "not_applicable";
    else if (recent) stages[stage] = "pending";
    else {
      stages[stage] = "missing";
      differences.add("missing_stage");
    }
  });
  return { order, stages, differences: [...differences], sources };
}

function emptyTotals() {
  return { vtex: 0, hermes: 0, sat: 0, dynamics: 0, fulfillment: 0, differences: 0 };
}

export async function reconcileOrders(from: string, to: string, bannerCodes: string[]): Promise<ReconciliationResponse> {
  const configs = bannerCodes.map(getBannerConfig).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const warnings = new Set<string>();
  const cohorts = await Promise.allSettled(configs.map((config) => listVtexOrders(config, from, to)));
  const baseOrders: NormalizedOrder[] = [];
  cohorts.forEach((result, index) => {
    if (result.status === "fulfilled") baseOrders.push(...result.value);
    else warnings.add(result.reason instanceof Error ? result.reason.message : `VTEX ${configs[index].bannerCode} no disponible.`);
  });
  const orders = await Promise.all(baseOrders.map((order) => reconcileOne(order, warnings)));
  const totals = emptyTotals();
  const byDay = new Map<string, ReturnType<typeof emptyTotals>>();
  for (const item of orders) {
    const date = item.order.createdAt.slice(0, 10);
    const daily = byDay.get(date) ?? emptyTotals();
    for (const stage of ["vtex", ...downstream] as OrderStage[]) {
      if (item.stages[stage] === "present") { totals[stage] += 1; daily[stage] += 1; }
    }
    if (item.differences.length) { totals.differences += 1; daily.differences += 1; }
    byDay.set(date, daily);
  }
  return {
    generatedAt: new Date().toISOString(), from, to, banners: configs.map((item) => item.bannerCode), totals,
    daily: [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, dayTotals]) => ({ date, totals: dayTotals })),
    orders: orders.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt)), warnings: [...warnings],
  };
}
