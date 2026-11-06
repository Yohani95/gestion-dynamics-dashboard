import "server-only";
import type { HermesBannerConfig } from "./types";

const definitions = [
  { code: "THELINE", prefix: "THELINE", name: "The Line", instance: "default" as const },
  /**
   * AndPac en UI / VTEX / pedidos (IdSite 1151).
   * En HermesDb catálogo y ejecuciones usan BannerCode SALTY.
   */
  {
    code: "ANDPAC",
    prefix: "ANDPAC",
    name: "AndPac",
    instance: "andpac" as const,
    defaultHermesBanner: "SALTY",
  },
  /** HIT opera en srv-ventas (instancia default / TL Group). */
  { code: "HIT", prefix: "HIT", name: "HIT", instance: "default" as const },
];

/** Evita pegar por error el nombre del header VTEX dentro del valor del env. */
function normalizeVtexCredential(value: string, headerName: "AppKey" | "AppToken") {
  const trimmed = value.trim();
  const prefix = `X-VTEX-API-${headerName}=`;
  return trimmed.toLowerCase().startsWith(prefix.toLowerCase())
    ? trimmed.slice(prefix.length).trim()
    : trimmed;
}

export function getBannerConfigs(): HermesBannerConfig[] {
  return definitions.map((item) => {
    const hermesBanner =
      process.env[`HERMES_${item.prefix}_HERMES_BANNER`]?.trim() ||
      ("defaultHermesBanner" in item ? item.defaultHermesBanner : undefined) ||
      item.code;
    return {
      bannerCode: item.code,
      hermesBannerCode: hermesBanner.toUpperCase(),
      name: process.env[`HERMES_${item.prefix}_NAME`]?.trim() || item.name,
      vtexAccount: process.env[`VTEX_${item.prefix}_ACCOUNT`]?.trim() || "",
      vtexAppKey: normalizeVtexCredential(process.env[`VTEX_${item.prefix}_APP_KEY`] || "", "AppKey"),
      vtexAppToken: normalizeVtexCredential(process.env[`VTEX_${item.prefix}_APP_TOKEN`] || "", "AppToken"),
      idSite: process.env[`HERMES_${item.prefix}_ID_SITE`]?.trim() || "",
      instance: item.instance,
      erpCompany: process.env[`HERMES_${item.prefix}_ERP_COMPANY`]?.trim() || "",
      fulfillmentPolicy:
        process.env[`HERMES_${item.prefix}_FULFILLMENT_POLICY`]?.trim().toLowerCase() === "eit"
          ? "eit"
          : process.env[`HERMES_${item.prefix}_FULFILLMENT_POLICY`]?.trim().toLowerCase() === "store"
            ? "store"
            : "auto",
    };
  });
}

export function getBannerConfig(code: string) {
  return getBannerConfigs().find((item) => item.bannerCode === code.trim().toUpperCase());
}

/** BannerCode real en HermesDb para catálogo / ejecuciones. */
export function resolveHermesBannerCode(code: string) {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed || trimmed === "ALL") return trimmed;
  return getBannerConfig(trimmed)?.hermesBannerCode || trimmed;
}

export function getHermesApiConfig() {
  return {
    baseUrl: process.env.HERMES_API_BASE_URL?.trim().replace(/\/$/, "") || "",
    apiKey: process.env.HERMES_DASHBOARD_API_KEY?.trim() || "",
  };
}

export function getHermesCoreConfig() {
  return {
    baseUrl: process.env.HERMES_CORE_BASE_URL?.trim().replace(/\/$/, "") || "",
    username: process.env.HERMES_CORE_USERNAME?.trim() || "",
    password: process.env.HERMES_CORE_PASSWORD || "",
  };
}

export function getGraceMinutes() {
  const value = Number(process.env.HERMES_ORDER_GRACE_MINUTES ?? "60");
  return Number.isFinite(value) && value >= 0 ? value : 60;
}
