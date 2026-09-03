import "server-only";
import type { HermesBannerConfig } from "./types";

const definitions = [
  { code: "THELINE", prefix: "THELINE", name: "The Line", instance: "default" as const },
  { code: "TECNOBUY", prefix: "TECNOBUY", name: "TecnoBuy", instance: "tecnobuy" as const },
  { code: "SALTY", prefix: "SALTY", name: "Salty", instance: "andpac" as const },
  { code: "ANDPAC", prefix: "ANDPAC", name: "AndPac", instance: "andpac" as const },
];

export function getBannerConfigs(): HermesBannerConfig[] {
  return definitions.map((item) => ({
    bannerCode: item.code,
    name: process.env[`HERMES_${item.prefix}_NAME`]?.trim() || item.name,
    vtexAccount: process.env[`VTEX_${item.prefix}_ACCOUNT`]?.trim() || "",
    vtexAppKey: process.env[`VTEX_${item.prefix}_APP_KEY`]?.trim() || "",
    vtexAppToken: process.env[`VTEX_${item.prefix}_APP_TOKEN`]?.trim() || "",
    idSite: process.env[`HERMES_${item.prefix}_ID_SITE`]?.trim() || "",
    instance: item.instance,
    erpCompany: process.env[`HERMES_${item.prefix}_ERP_COMPANY`]?.trim() || "",
    fulfillmentPolicy:
      process.env[`HERMES_${item.prefix}_FULFILLMENT_POLICY`]?.trim().toLowerCase() === "eit"
        ? "eit"
        : process.env[`HERMES_${item.prefix}_FULFILLMENT_POLICY`]?.trim().toLowerCase() === "store"
          ? "store"
          : "auto",
  }));
}

export function getBannerConfig(code: string) {
  return getBannerConfigs().find((item) => item.bannerCode === code.trim().toUpperCase());
}

export function getHermesApiConfig() {
  return {
    baseUrl: process.env.HERMES_API_BASE_URL?.trim().replace(/\/$/, "") || "",
    apiKey: process.env.HERMES_DASHBOARD_API_KEY?.trim() || "",
  };
}

export function getGraceMinutes() {
  const value = Number(process.env.HERMES_ORDER_GRACE_MINUTES ?? "60");
  return Number.isFinite(value) && value >= 0 ? value : 60;
}
