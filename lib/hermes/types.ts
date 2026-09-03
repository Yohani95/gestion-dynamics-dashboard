export type OrderStage = "vtex" | "hermes" | "sat" | "dynamics" | "fulfillment";
export type OrderStageStatus = "present" | "missing" | "pending" | "not_applicable" | "unavailable";
export type OrderDifference = "missing_stage" | "amount" | "line" | "destination";

export type NormalizedOrder = {
  bannerCode: string;
  orderId: string;
  orderGroup: string | null;
  createdAt: string;
  status: string | null;
  totalGross: number | null;
  lines: Array<{ sku: string; ean: string | null; quantity: number }>;
  destination: { type: "eit" | "store" | "unknown"; code: string | null };
  rawJson: unknown;
};

export type ReconciledOrder = {
  order: NormalizedOrder;
  stages: Record<OrderStage, OrderStageStatus>;
  differences: OrderDifference[];
  sources: Partial<Record<OrderStage, NormalizedOrder>>;
};

export type ReconciliationResponse = {
  generatedAt: string;
  from: string;
  to: string;
  banners: string[];
  totals: Record<OrderStage | "differences", number>;
  daily: Array<{ date: string; totals: Record<OrderStage | "differences", number> }>;
  orders: ReconciledOrder[];
  warnings: string[];
};

export type HermesBannerConfig = {
  bannerCode: string;
  name: string;
  vtexAccount: string;
  vtexAppKey: string;
  vtexAppToken: string;
  idSite: string;
  instance: "default" | "tecnobuy" | "andpac";
  erpCompany: string;
  fulfillmentPolicy: "eit" | "store" | "auto";
};
