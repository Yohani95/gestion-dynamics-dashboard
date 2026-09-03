import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { fetchHermesDashboard } from "@/lib/hermes/providers";

export async function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const session = getAdminSessionFromRequest(request);
  const instance = request.headers.get("x-instance") || "default";
  if (!session || session.role !== "ADMIN") {
    await insertAdvancedAuditSafe({ instance, userApp: session?.username, action: "RETRY", targetType: "HERMES", targetName: runId, result: "DENIED", detail: "Sesión ADMIN requerida." });
    return NextResponse.json({ error: "Sesión ADMIN requerida." }, { status: 403 });
  }
  try {
    const result = await fetchHermesDashboard(`/api/v1/integrations/runs/${encodeURIComponent(runId)}/retry`, { method: "POST", body: "{}" });
    const retryRunId = result && typeof result === "object" && "retryRunId" in result ? String((result as { retryRunId: unknown }).retryRunId) : "sin-run-id";
    await insertAdvancedAuditSafe({ instance, userApp: session.username, action: "RETRY", targetType: "HERMES", targetName: runId, result: "SUCCESS", detail: `retryRunId=${retryRunId}` });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falló el reintento.";
    await insertAdvancedAuditSafe({ instance, userApp: session.username, action: "RETRY", targetType: "HERMES", targetName: runId, result: "FAILED", detail: message });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
