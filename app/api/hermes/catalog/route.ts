import { NextRequest, NextResponse } from "next/server";
import { resolveHermesBannerCode } from "@/lib/hermes/config";
import { searchHermesCatalog } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("query") || "";
  const bannerCode = resolveHermesBannerCode(request.nextUrl.searchParams.get("bannerCode") || "");
  const page = Number(request.nextUrl.searchParams.get("page") || 1);
  const pageSize = Number(request.nextUrl.searchParams.get("pageSize") || 50);
  try {
    return NextResponse.json(await searchHermesCatalog(query, bannerCode, page, pageSize), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "HERMES no disponible." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
