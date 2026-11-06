export const PICKING_BANNERS = [
  { code: "THELINE", label: "The Line" },
  { code: "HIT", label: "HIT" },
  { code: "COMERCIALIZADORA", label: "Comercializadora" },
  { code: "ANDPAC", label: "AndPac" },
] as const;

export type PickingBannerCode = (typeof PICKING_BANNERS)[number]["code"];

export type PickingStatusRow = {
  status: string;
  count: number;
};

export type PickingStoreRow = {
  banner: PickingBannerCode;
  bannerLabel: string;
  store: string;
  orders: number;
  accepted: number;
  rejected: number;
  partial: number;
  rejectedWithoutTime: number;
  rejectRate: number;
  acceptCount: number;
  acceptMedianMinutes: number | null;
  acceptAvgMinutes: number | null;
  pickupCount: number;
  pickupMedianMinutes: number | null;
  pickupAvgMinutes: number | null;
};

export type PickingRejectionRow = {
  banner: PickingBannerCode;
  bannerLabel: string;
  orderId: string;
  store: string;
  kind: "total" | "partial";
  sku: string;
  quantity: number;
  acceptedQty: number;
  rejectedQty: number;
  reason: string | null;
  loadedAt: string;
  rejectMinutes: number | null;
};

export type PickingTotals = {
  orders: number;
  accepted: number;
  rejected: number;
  partial: number;
  acceptCount: number;
  acceptMedianMinutes: number | null;
  acceptAvgMinutes: number | null;
  pickupCount: number;
  pickupMedianMinutes: number | null;
  pickupAvgMinutes: number | null;
  rejectedWithoutTime: number;
};

export type PickingReport = {
  generatedAt: string;
  from: string;
  to: string;
  banners: PickingBannerCode[];
  warnings: string[];
  totals: PickingTotals;
  statuses: PickingStatusRow[];
  stores: PickingStoreRow[];
  rejections: PickingRejectionRow[];
};

export function pickingBannerLabel(code: string) {
  return PICKING_BANNERS.find((item) => item.code === code)?.label ?? code;
}

export function isPickingBanner(value: string): value is PickingBannerCode {
  return PICKING_BANNERS.some((item) => item.code === value);
}
