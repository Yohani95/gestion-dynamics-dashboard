import type { MeliAppKey } from "./config";

export type MeliSkuSource = "SELLER_SKU" | "SELLER_CUSTOM_FIELD" | "NONE";

export type MeliReturnItem = {
  id: number;
  itemId: string;
  variationId: string | null;
  sku: string | null;
  skuSource: MeliSkuSource;
  title: string;
  variation: string | null;
  imageUrl: string | null;
  soldQuantity: number;
  returnedQuantity: number | null;
};

export type MeliReturnRecord = {
  id: number;
  sellerId: string;
  returnId: string;
  claimId: string;
  orderId: string;
  shipmentId: string | null;
  tracking: string | null;
  claimStatus: string | null;
  returnStatus: string | null;
  shipmentStatus: string | null;
  displayStatus: string;
  reason: string | null;
  destination: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  deliveredAt: string | null;
  syncedAt: string;
  items: MeliReturnItem[];
};

export type MeliReturnListResult = {
  items: MeliReturnRecord[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type MeliConnectionStatus = {
  appKey: MeliAppKey;
  displayName: string;
  configured: boolean;
  connected: boolean;
  sellerId: string | null;
  siteId: string | null;
  expiresAt: string | null;
  lastRefreshAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
};

export type MeliConnectionsStatus = {
  accounts: MeliConnectionStatus[];
  canManage: boolean;
};

export type NormalizedMeliReturn = {
  sellerId: string;
  returnId: string;
  claimId: string;
  orderId: string;
  shipmentId: string | null;
  tracking: string | null;
  trackingNormalized: string | null;
  claimStatus: string | null;
  returnStatus: string | null;
  shipmentStatus: string | null;
  displayStatus: string;
  reason: string | null;
  destination: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  deliveredAt: Date | null;
  items: Array<{
    itemId: string;
    variationId: string | null;
    sku: string | null;
    skuSource: MeliSkuSource;
    title: string;
    variation: string | null;
    imageUrl: string | null;
    soldQuantity: number;
    returnedQuantity: number | null;
  }>;
};
