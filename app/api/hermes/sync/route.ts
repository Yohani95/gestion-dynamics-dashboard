import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest, hasPermission, PERMISSION } from "@/lib/auth";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { getBannerConfig } from "@/lib/hermes/config";
import { fetchHermesDashboard } from "@/lib/hermes/providers";

export async function POST(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  const body = await request.json().catch(() => ({})) as { bannerCode?: string; integrationTypes?: number[]; includeImages?: boolean };
  const config = getBannerConfig(body.bannerCode || "");
  if (!session || !hasPermission(session, PERMISSION.HERMES_OPERATE)) {
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session?.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "DENIED", detail: "Se requiere permiso hermes.operate." });
    return NextResponse.json({ error: "No tienes permiso para sincronizar HERMES." }, { status: 403 });
  }
  try {
    const payload = {
      ...body,
      bannerCode: config?.hermesBannerCode || body.bannerCode,
    };
    const result = await fetchHermesDashboard("/api/v1/integrations/hermes/sync", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const runId = result && typeof result === "object" && "runId" in result ? String((result as { runId: unknown }).runId) : "sin-run-id";
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "SUCCESS", detail: `runId=${runId}` });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falló la sincronización.";
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "FAILED", detail: message });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
