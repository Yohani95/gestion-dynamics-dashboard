"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type {
  ModdoPresence,
  OrderDiagnosis,
  ReconciledOrder,
  ReconciliationResponse,
} from "@/lib/hermes/types";

export type CatalogItem = {
  bannerCode: string;
  parentCode: string;
  name: string;
  brand: string;
  variantCount: number;
  imageCount: number;
  updatedAtUtc: string;
};

export type CatalogStockRow = {
  ean: string;
  sku: string;
  store: string;
  entity?: string;
  entityLabel?: string;
  satStock: number;
  dynStock: number;
  diff: number;
  asOf: string | null;
};

export type CatalogTrace = {
  bannerCode: string;
  parentCode: string;
  name: string;
  brand: string;
  variants: Array<{ sku: string; ean: string | null; color: string | null; size: string | null }>;
  images: string[];
  sentSuccessfully: boolean;
  stockSentSuccessfully?: boolean | null;
  stockSendsPending?: boolean;
  dispatches: Array<{
    runId: string;
    queueItemId: string;
    integrationType: string;
    queueStatus: string;
    responseStatusCode: number | null;
    productFoundInPayload: boolean;
    successful: boolean;
    requestJson: unknown;
    responseJson: unknown;
  }>;
  stockDispatches?: Array<{
    runId: string;
    queueItemId: string;
    integrationType: string;
    queueStatus: string;
    responseStatusCode: number | null;
    statusCode: number | null;
    successful: boolean;
    matchedSupplies: Array<{ ean: string; stock: number; idTienda: string }>;
    entityKeys: unknown;
    responsePreview?: string | null;
    enqueuedAtUtc?: string | null;
    processedAtUtc?: string | null;
  }>;
};

export type HermesDbOrderRecord = {
  id: string;
  idSite: string | null;
  orderNumber: string;
  generalOrderNumber: string | null;
  internalOrderId: number | null;
  orderDateUtc: string | null;
  status: number;
  externalStatusId: number | null;
  channel: string | null;
  amount: number | null;
  firstSeenAtUtc: string | null;
  lastSeenAtUtc: string | null;
  lastPolledAtUtc: string | null;
  rawJson?: unknown;
};

type CatalogState = {
  query: string;
  banner: string;
  items: CatalogItem[];
  trace: CatalogTrace | null;
  stock: CatalogStockRow[];
  error: string;
};

type OrdersState = {
  from: string;
  to: string;
  banner: string;
  difference: string;
  tableQuery: string;
  data: ReconciliationResponse | null;
  error: string;
  expanded: string | null;
  lookupOrderId: string;
  lookupRecord: HermesDbOrderRecord | null;
  lookupReconciled: ReconciledOrder | null;
  lookupModdo: ModdoPresence | null;
  lookupDiagnosis: OrderDiagnosis | null;
  lookupWarnings: string[];
  lookupExpanded: boolean;
  lookupError: string;
  lookupMessage: string;
  page: number;
  pageSize: number;
};

function dateDaysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

type HermesViewStateValue = {
  catalog: CatalogState;
  setCatalog: (patch: Partial<CatalogState> | ((prev: CatalogState) => CatalogState)) => void;
  orders: OrdersState;
  setOrders: (patch: Partial<OrdersState> | ((prev: OrdersState) => OrdersState)) => void;
};

const HermesViewStateContext = createContext<HermesViewStateValue | null>(null);

export function HermesViewStateProvider({ children }: { children: ReactNode }) {
  const [catalog, setCatalogState] = useState<CatalogState>({
    query: "",
    banner: "ALL",
    items: [],
    trace: null,
    stock: [],
    error: "",
  });
  const [orders, setOrdersState] = useState<OrdersState>({
    from: dateDaysAgo(0),
    to: dateDaysAgo(0),
    banner: "THELINE",
    difference: "all",
    tableQuery: "",
    data: null,
    error: "",
    expanded: null,
    lookupOrderId: "",
    lookupRecord: null,
    lookupReconciled: null,
    lookupModdo: null,
    lookupDiagnosis: null,
    lookupWarnings: [],
    lookupExpanded: true,
    lookupError: "",
    lookupMessage: "",
    page: 1,
    pageSize: 50,
  });

  const value = useMemo<HermesViewStateValue>(
    () => ({
      catalog,
      setCatalog: (patch) => {
        setCatalogState((prev) => (typeof patch === "function" ? patch(prev) : { ...prev, ...patch }));
      },
      orders,
      setOrders: (patch) => {
        setOrdersState((prev) => (typeof patch === "function" ? patch(prev) : { ...prev, ...patch }));
      },
    }),
    [catalog, orders],
  );

  return <HermesViewStateContext.Provider value={value}>{children}</HermesViewStateContext.Provider>;
}

export function useHermesViewState() {
  const ctx = useContext(HermesViewStateContext);
  if (!ctx) throw new Error("useHermesViewState debe usarse dentro de HermesViewStateProvider");
  return ctx;
}
