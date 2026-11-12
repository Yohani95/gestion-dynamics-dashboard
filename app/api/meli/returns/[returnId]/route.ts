import { NextRequest, NextResponse } from "next/server";
import { requireMeliViewer } from "@/lib/meli/authz";
import { getReturnByExternalId } from "@/lib/meli/database";
import { resolveMeliAppKey } from "@/lib/meli/config";

export async function GET(request: NextRequest, { params }: { params: Promise<{ returnId: string }> }) {
  if (!await requireMeliViewer(request)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  const { returnId } = await params;
  const appKey = resolveMeliAppKey(request.nextUrl.searchParams.get("appKey"));
  const item = await getReturnByExternalId(appKey, decodeURIComponent(returnId));
  if (!item) return NextResponse.json({ error: "Devolucion no encontrada." }, { status: 404 });
  return NextResponse.json(item, { headers: { "Cache-Control": "no-store" } });
}
