import "server-only";
import { getMeliConfig, type MeliAppKey } from "./config";
import { getValidAccessToken } from "./database";

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user_id?: number | string;
};

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function tokenRequest(appKey: MeliAppKey, values: Record<string, string>) {
  const config = getMeliConfig(appKey);
  const response = await fetch(`${config.apiBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values),
    cache: "no-store",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string; error_description?: string } | null;
    const code = payload?.error?.replace(/[^a-z0-9_-]/gi, "").slice(0, 80);
    const description = payload?.error_description?.replace(/[\r\n]+/g, " ").slice(0, 400);
    const detail = [code, description].filter(Boolean).join(": ");
    throw new Error(`Mercado Libre OAuth respondio ${response.status}${detail ? ` (${detail})` : ""}.`);
  }
  const payload = await response.json() as TokenResponse;
  if (!payload.access_token || !payload.refresh_token) throw new Error("Respuesta OAuth incompleta.");
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresIn: Number(payload.expires_in ?? 21600),
    userId: payload.user_id ? String(payload.user_id) : null,
  };
}

export function buildAuthorizationUrl(appKey: MeliAppKey, state: string, codeChallenge: string) {
  const config = getMeliConfig(appKey);
  const url = new URL(`${config.authBaseUrl}/authorization`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export function exchangeAuthorizationCode(appKey: MeliAppKey, code: string, codeVerifier: string) {
  const config = getMeliConfig(appKey);
  return tokenRequest(appKey, {
    grant_type: "authorization_code",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  });
}

async function refreshToken(appKey: MeliAppKey, refreshToken: string) {
  const config = getMeliConfig(appKey);
  return tokenRequest(appKey, {
    grant_type: "refresh_token",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
  });
}

async function authenticatedRequest(appKey: MeliAppKey, path: string, forceRefresh = false): Promise<Response> {
  const config = getMeliConfig(appKey);
  const token = await getValidAccessToken(appKey, (value) => refreshToken(appKey, value), forceRefresh);
  const url = path.startsWith("http") ? path : `${config.apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token.accessToken}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    lastResponse = response;
    if (response.status !== 429 && response.status < 500) return response;
    const retryAfter = Number(response.headers.get("retry-after") ?? "0");
    const delay = retryAfter > 0 ? retryAfter * 1000 : Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
    await wait(delay);
  }
  return lastResponse!;
}

export async function meliGet<T = unknown>(appKey: MeliAppKey, path: string, allowNotFound = false): Promise<T | null> {
  let response = await authenticatedRequest(appKey, path);
  if (response.status === 401) response = await authenticatedRequest(appKey, path, true);
  if (allowNotFound && response.status === 404) return null;
  if (!response.ok) {
    const resource = new URL(path, "https://api.mercadolibre.com").pathname;
    throw new Error(`Mercado Libre respondio ${response.status} en ${resource}.`);
  }
  return response.json() as Promise<T>;
}

export async function getMeliIdentity(appKey: MeliAppKey, accessToken: string) {
  const config = getMeliConfig(appKey);
  const response = await fetch(`${config.apiBaseUrl}/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`No fue posible validar la cuenta (${response.status}).`);
  return response.json() as Promise<{ id: number | string; site_id?: string; nickname?: string }>;
}
