import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { getMeliInternalSecret, resolveMeliAppKey } from "@/lib/meli/config";
import { syncMeliReturns, type MeliSyncMode } from "@/lib/meli/sync";

function validSignature(timestamp: string, body: string, signature: string) {
  const epoch = Number(timestamp);
  if (!Number.isFinite(epoch) || Math.abs(Date.now() - epoch) > 5 * 60_000) return false;
  const expected = createHmac("sha256", getMeliInternalSecret()).update(`${timestamp}.${body}`).digest("hex");
  if (expected.length !== signature.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

export async function POST(request: NextRequest) {
  const raw = await request.text();
  const timestamp = request.headers.get("x-meli-timestamp") ?? "";
  const signature = request.headers.get("x-meli-signature") ?? "";
  try {
    if (!validSignature(timestamp, raw, signature)) return NextResponse.json({ error: "Firma interna invalida." }, { status: 401 });
    const body = JSON.parse(raw || "{}") as { mode?: MeliSyncMode; appKey?: string };
    const mode: MeliSyncMode = body.mode === "initial" || body.mode === "reconcile" ? body.mode : "incremental";
    const appKey = body.appKey ? resolveMeliAppKey(body.appKey) : undefined;
    const result = await syncMeliReturns(mode, appKey);
    await insertAdvancedAuditSafe({ instance: "default", userApp: "scheduler", action: "SYNC", targetType: "MELI", targetName: mode, result: "SUCCESS", detail: JSON.stringify(result).slice(0, 1900) });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Fallo sincronizacion Mercado Libre.";
    await insertAdvancedAuditSafe({ instance: "default", userApp: "scheduler", action: "SYNC", targetType: "MELI", targetName: "returns", result: "FAILED", detail: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
