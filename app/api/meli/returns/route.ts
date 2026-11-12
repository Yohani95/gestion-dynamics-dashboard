import { NextRequest, NextResponse } from "next/server";
import { requireMeliViewer } from "@/lib/meli/authz";
import { listReturns } from "@/lib/meli/database";
import { resolveMeliAppKey } from "@/lib/meli/config";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!await requireMeliViewer(request)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  const query = request.nextUrl.searchParams;
  const rawPage = Number(query.get("page") || 1);
  const rawPageSize = Number(query.get("pageSize") || 25);
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  const pageSize = Number.isFinite(rawPageSize) ? Math.min(100, Math.max(10, Math.trunc(rawPageSize))) : 25;
  const from = query.get("from") ?? undefined;
  const to = query.get("to") ?? undefined;
  if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))) {
    return NextResponse.json({ error: "Rango de fechas invalido." }, { status: 400 });
  }
  try {
    const appKey = resolveMeliAppKey(query.get("appKey"));
    const result = await listReturns({ appKey, page, pageSize, search: query.get("search") ?? undefined, status: query.get("status") ?? undefined, from, to });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No fue posible listar devoluciones." }, { status: 500 });
  }
}
