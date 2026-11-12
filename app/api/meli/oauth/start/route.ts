import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { requireMeliManager } from "@/lib/meli/authz";
import { buildAuthorizationUrl } from "@/lib/meli/client";
import { getMeliConfig, resolveMeliAppKey } from "@/lib/meli/config";
import { createPkcePair } from "@/lib/meli/crypto";
import { createOAuthState } from "@/lib/meli/database";

export async function POST(request: NextRequest) {
  const session = await requireMeliManager(request);
  if (!session) return NextResponse.json({ error: "Se requiere permiso de administracion Mercado Libre." }, { status: 403 });
  try {
    const body = await request.json().catch(() => ({})) as { appKey?: string };
    const appKey = resolveMeliAppKey(body.appKey);
    getMeliConfig(appKey);
    const state = randomBytes(32).toString("base64url");
    const pkce = createPkcePair();
    await createOAuthState(state, session.username, pkce.verifier, appKey);
    await insertAdvancedAuditSafe({ instance: "default", userApp: session.username, action: "OAUTH_START", targetType: "MELI", targetName: appKey, result: "SUCCESS" });
    return NextResponse.json({ authorizationUrl: buildAuthorizationUrl(appKey, state, pkce.challenge) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible iniciar OAuth.";
    await insertAdvancedAuditSafe({ instance: "default", userApp: session.username, action: "OAUTH_START", targetType: "MELI", targetName: "SELLER", result: "FAILED", detail: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
