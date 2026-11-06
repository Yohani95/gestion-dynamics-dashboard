import { NextRequest, NextResponse } from "next/server";
import { resolveHermesBannerCode } from "@/lib/hermes/config";
import { getHermesProductTrace } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ parentCode: string }> }) {
  const { parentCode } = await params;
  const bannerCode = resolveHermesBannerCode(request.nextUrl.searchParams.get("bannerCode") || "THELINE");
  try {
    const result = await getHermesProductTrace(parentCode, bannerCode);
    return result === null
      ? NextResponse.json({ error: "Producto no encontrado." }, { status: 404 })
      : NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "HERMES no disponible." },
      { status: 502 },
    );
  }
}
