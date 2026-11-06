import { NextRequest, NextResponse } from "next/server";
import { resolveHermesBannerCode } from "@/lib/hermes/config";
import { getHermesRun, getHermesRuns } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const runId = request.nextUrl.searchParams.get("runId");
  try {
    const result = runId
      ? await getHermesRun(runId)
      : await getHermesRuns(
          resolveHermesBannerCode(request.nextUrl.searchParams.get("bannerCode") || ""),
          Number(request.nextUrl.searchParams.get("page") || 1),
          Number(request.nextUrl.searchParams.get("pageSize") || 50),
        );
    return result === null
      ? NextResponse.json({ error: "Ejecución no encontrada." }, { status: 404 })
      : NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "HERMES no disponible." },
      { status: 502 },
    );
  }
}
