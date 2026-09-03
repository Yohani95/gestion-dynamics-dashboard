import { NextRequest, NextResponse } from "next/server";
import { searchHermesCatalog } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = new URLSearchParams();
  for (const key of ["query", "bannerCode", "page", "pageSize"]) {
    const value = request.nextUrl.searchParams.get(key); if (value) params.set(key, value);
  }
  try { return NextResponse.json(await searchHermesCatalog(params.get("query") || "", params.get("bannerCode") || "", Number(params.get("page") || 1), Number(params.get("pageSize") || 50)), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "HERMES no disponible." }, { status: 502, headers: { "Cache-Control": "no-store" } }); }
}
