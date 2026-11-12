import { NextRequest, NextResponse } from "next/server";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { requireMeliManager } from "@/lib/meli/authz";
import { resolveMeliAppKey } from "@/lib/meli/config";
import { disconnectAccount } from "@/lib/meli/database";

export async function POST(request: NextRequest) {
  const session = await requireMeliManager(request);
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  try {
    const body = await request.json().catch(() => ({})) as { appKey?: string };
    const appKey = resolveMeliAppKey(body.appKey);
    await disconnectAccount(appKey);
    await insertAdvancedAuditSafe({ instance: "default", userApp: session.username, action: "OAUTH_DISCONNECT", targetType: "MELI", targetName: appKey, result: "SUCCESS" });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No fue posible desconectar." }, { status: 500 });
  }
}
