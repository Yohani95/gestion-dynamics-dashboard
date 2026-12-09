export type OrderStage = "vtex" | "hermes" | "sat" | "dynamics" | "fulfillment";
export type OrderStageStatus = "present" | "missing" | "pending" | "not_applicable" | "unavailable";
export type OrderDifference = "missing_stage" | "amount" | "line" | "destination" | "no_stock";

export type OrderDiagnosisCause =
  | "sin_incidencia"
  | "ean_duplicado_vtex"
  | "sku_no_encontrado"
  | "producto_no_en_hermes"
  | "talla_sin_mapear"
  | "categoria_faltante_dynamics"
  | "polling_hermes_detenido"
  | "envio_producto_moddo_fallido"
  | "sin_stock"
  | "sin_stock_recuperado"
  | "no_identificado";

export type DiagnosisConfidence = "confirmed" | "probable" | "unknown";
export type DiagnosisEvidenceStatus = "matched" | "missing" | "available" | "unavailable";

export type OrderDiagnosisEvidence = {
  source: "VTEX" | "HERMES_DB" | "HERMES_API" | "MODDO" | "GESTION";
  status: DiagnosisEvidenceStatus;
  summary: string;
  detail?: string | null;
};

export type OrderLineDiagnosis = {
  skuId: string | null;
  sku: string;
  ean: string | null;
  name: string | null;
  size: string | null;
  parentCode: string | null;
  cause: OrderDiagnosisCause;
  confidence: DiagnosisConfidence;
  title: string;
  action: string;
  owner: string;
  evidence: OrderDiagnosisEvidence[];
};

export type OrderDiagnosis = {
  generatedAt: string;
  bannerCode: string;
  orderId: string;
  cause: OrderDiagnosisCause;
  confidence: DiagnosisConfidence;
  title: string;
  action: string;
  owner: string;
  lines: OrderLineDiagnosis[];
  evidence: OrderDiagnosisEvidence[];
  warnings: string[];
};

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

/** Presencia del pedido en MODDO en vivo. Solo se consulta al buscar un pedido. */
export type ModdoPresence = {
  status: OrderStageStatus;
  order: NormalizedOrder | null;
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
  /** Código en HermesDb (canonical_products / integration_runs). Puede diferir del banner VTEX. */
  hermesBannerCode: string;
  name: string;
  vtexAccount: string;
  vtexAppKey: string;
  vtexAppToken: string;
  idSite: string;
  instance: "default" | "tecnobuy" | "andpac";
  erpCompany: string;
  fulfillmentPolicy: "eit" | "store" | "auto";
};
