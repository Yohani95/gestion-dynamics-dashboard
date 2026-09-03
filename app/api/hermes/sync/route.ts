import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { getBannerConfig } from "@/lib/hermes/config";
import { fetchHermesDashboard } from "@/lib/hermes/providers";

export async function POST(request: NextRequest) {
  const session = getAdminSessionFromRequest(request);
  const body = await request.json().catch(() => ({})) as { bannerCode?: string; integrationTypes?: number[]; includeImages?: boolean };
  const config = getBannerConfig(body.bannerCode || "");
  if (!session || session.role !== "ADMIN") {
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session?.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "DENIED", detail: "Sesión ADMIN requerida." });
    return NextResponse.json({ error: "Sesión ADMIN requerida." }, { status: 403 });
  }
  try {
    const result = await fetchHermesDashboard("/api/v1/integrations/hermes/sync", { method: "POST", body: JSON.stringify(body) });
    const runId = result && typeof result === "object" && "runId" in result ? String((result as { runId: unknown }).runId) : "sin-run-id";
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "SUCCESS", detail: `runId=${runId}` });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falló la sincronización.";
    await insertAdvancedAuditSafe({ instance: config?.instance ?? "default", userApp: session.username, action: "SYNC", targetType: "HERMES", targetName: body.bannerCode || "UNKNOWN", result: "FAILED", detail: message });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
