import { NextRequest, NextResponse } from "next/server";
import { requireMeliViewer } from "@/lib/meli/authz";
import { findReturnsByLookup } from "@/lib/meli/database";
import { resolveMeliAppKey } from "@/lib/meli/config";

export async function GET(request: NextRequest) {
  if (!await requireMeliViewer(request)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  const value = request.nextUrl.searchParams.get("tracking")?.trim();
  if (!value || value.length > 180) return NextResponse.json({ error: "Tracking o identificador invalido." }, { status: 400 });
  try {
    const appKey = resolveMeliAppKey(request.nextUrl.searchParams.get("appKey"));
    return NextResponse.json({ items: await findReturnsByLookup(appKey, value) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No fue posible buscar el paquete." }, { status: 500 });
  }
}
