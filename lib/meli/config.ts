import "server-only";

export type MeliAppKey = "tl-puma" | "latin-brands";

export const MELI_APPS: ReadonlyArray<{ key: MeliAppKey; displayName: string }> = [
  { key: "tl-puma", displayName: "TL Puma" },
  { key: "latin-brands", displayName: "Latin Brands" },
];

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} no configurado.`);
  return value;
}

export function resolveMeliAppKey(value?: string | null): MeliAppKey {
  if (!value || value === "tl-puma") return "tl-puma";
  if (value === "latin-brands") return "latin-brands";
  throw new Error("Aplicacion Mercado Libre invalida.");
}

export function getMeliConfig(appKey: MeliAppKey = "tl-puma") {
  const latinBrands = appKey === "latin-brands";
  return {
    appKey,
    displayName: MELI_APPS.find((app) => app.key === appKey)!.displayName,
    clientId: required(latinBrands ? "MELI_LATIN_BRANDS_CLIENT_ID" : "MELI_CLIENT_ID"),
    clientSecret: required(latinBrands ? "MELI_LATIN_BRANDS_CLIENT_SECRET" : "MELI_CLIENT_SECRET"),
    redirectUri: required("MELI_REDIRECT_URI"),
    apiBaseUrl: (process.env.MELI_API_BASE_URL?.trim() || "https://api.mercadolibre.com").replace(/\/$/, ""),
    authBaseUrl: (process.env.MELI_AUTH_BASE_URL?.trim() || "https://auth.mercadolibre.cl").replace(/\/$/, ""),
  };
}

export function isMeliAppConfigured(appKey: MeliAppKey) {
  const latinBrands = appKey === "latin-brands";
  return Boolean(
    process.env[latinBrands ? "MELI_LATIN_BRANDS_CLIENT_ID" : "MELI_CLIENT_ID"]?.trim()
    && process.env[latinBrands ? "MELI_LATIN_BRANDS_CLIENT_SECRET" : "MELI_CLIENT_SECRET"]?.trim()
    && process.env.MELI_REDIRECT_URI?.trim(),
  );
}

export function getMeliInternalSecret() {
  return required("MELI_INTERNAL_SYNC_SECRET");
}
