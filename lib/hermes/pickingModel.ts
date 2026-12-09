import type { PickingBannerCode, PickingReport, PickingStatusRow, PickingStoreRow, PickingTotals } from "./pickingTypes";

export type PickingOrderFact = {
  orderId: string;
  banner: PickingBannerCode;
  bannerLabel: string;
  store: string;
  status: string;
  decision: string;
  acceptMinutes: number | null;
  rejectMinutes: number | null;
  pickupMinutes: number | null;
  hasLineReject: boolean;
};

export function pickingMinutes(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const minutes = Number(value);
  return Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes) : null;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function average(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}

function aggregate(facts: PickingOrderFact[]) {
  const unique = new Map<string, PickingOrderFact>();
  for (const fact of facts) {
    const key = `${fact.banner}|${fact.orderId}`, previous = unique.get(key);
    unique.set(key, { ...fact, hasLineReject: fact.hasLineReject || !!previous?.hasLineReject });
  }
  const orders = [...unique.values()];
  const accept = orders.flatMap(order => order.acceptMinutes === null ? [] : [order.acceptMinutes]);
  const pickup = orders.flatMap(order => order.pickupMinutes === null ? [] : [order.pickupMinutes]);
  const totals: PickingTotals = {
    orders: orders.length,
    accepted: orders.filter(order => order.decision === "A").length,
    rejected: orders.filter(order => order.decision === "R").length,
    partial: orders.filter(order => order.decision === "A" && order.hasLineReject).length,
    rejectedWithoutTime: orders.filter(order => order.decision === "R" && order.rejectMinutes === null).length,
    acceptCount: accept.length, acceptMedianMinutes: median(accept), acceptAvgMinutes: average(accept),
    pickupCount: pickup.length, pickupMedianMinutes: median(pickup), pickupAvgMinutes: average(pickup),
  };
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.status, (counts.get(order.status) || 0) + 1);
  const statuses: PickingStatusRow[] = [...counts].map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status, "es"));
  return { totals, statuses };
}

/** A split order counts once globally and once in each store that prepares its lines. */
export function summarizePicking(orders: PickingOrderFact[]): Pick<PickingReport, "totals" | "statuses" | "stores"> {
  const groups = new Map<string, PickingOrderFact[]>();
  for (const order of orders) {
    const key = `${order.banner}|${order.store}`, group = groups.get(key) || [];
    group.push(order); groups.set(key, group);
  }
  const stores: PickingStoreRow[] = [...groups.values()].map(group => {
    const { totals } = aggregate(group), first = group[0];
    return { ...totals, banner: first.banner, bannerLabel: first.bannerLabel, store: first.store,
      rejectRate: totals.orders ? (totals.rejected + totals.partial) / totals.orders : 0 };
  }).sort((a, b) => b.rejected + b.partial - (a.rejected + a.partial) || b.orders - a.orders || a.store.localeCompare(b.store, "es"));
  return { ...aggregate(orders), stores };
}
