import { NextRequest, NextResponse } from "next/server";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { exchangeAuthorizationCode, getMeliIdentity } from "@/lib/meli/client";
import { getMeliConfig, type MeliAppKey } from "@/lib/meli/config";
import { consumeOAuthState, saveAccountTokens } from "@/lib/meli/database";

function redirect(key: "oauth" | "oauth_error", value: string, appKey: MeliAppKey = "tl-puma") {
  const publicOrigin = new URL(getMeliConfig().redirectUri).origin;
  const url = new URL("/integraciones/mercadolibre/devoluciones", publicOrigin);
  url.searchParams.set(key, value);
  url.searchParams.set("account", appKey);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim();
  const denied = request.nextUrl.searchParams.get("error")?.trim();
  if (denied) return redirect("oauth_error", "Autorizacion cancelada por Mercado Libre.");
  if (!code || !state) return redirect("oauth_error", "Respuesta OAuth incompleta.");
  let username = "oauth";
  let appKey: MeliAppKey = "tl-puma";
  try {
    const oauthState = await consumeOAuthState(state);
    username = oauthState.username;
    appKey = oauthState.appKey;
    const config = getMeliConfig(appKey);
    const tokens = await exchangeAuthorizationCode(appKey, code, oauthState.codeVerifier);
    const identity = await getMeliIdentity(appKey, tokens.accessToken);
    await saveAccountTokens({ appKey, displayName: config.displayName, sellerId: String(identity.id), siteId: identity.site_id ?? null, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresIn: tokens.expiresIn });
    await insertAdvancedAuditSafe({ instance: "default", userApp: username, action: "OAUTH_CONNECT", targetType: "MELI", targetName: `${appKey}:${identity.id}`, result: "SUCCESS" });
    return redirect("oauth", "connected", appKey);
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible completar OAuth.";
    await insertAdvancedAuditSafe({ instance: "default", userApp: username, action: "OAUTH_CONNECT", targetType: "MELI", targetName: "SELLER", result: "FAILED", detail: message });
    return redirect("oauth_error", "No fue posible conectar la cuenta. Revisa la configuracion y vuelve a intentar.", appKey);
  }
}
