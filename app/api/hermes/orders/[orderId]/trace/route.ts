import { NextRequest, NextResponse } from "next/server";
import { getBannerConfig } from "@/lib/hermes/config";
import { traceOrder } from "@/lib/hermes/orderTrace";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId: raw } = await params;
  const orderId = raw.trim();
  const banner = (request.nextUrl.searchParams.get("banner") || "THELINE").toUpperCase();
  const moddoWarehouse = request.nextUrl.searchParams.get("moddoWarehouse")?.trim() || undefined;
  const vtexWarehouse = request.nextUrl.searchParams.get("vtexWarehouse")?.trim() || undefined;
  const headers = { "Cache-Control": "no-store" };
  if (!orderId || orderId.length > 100 || !getBannerConfig(banner) || [moddoWarehouse, vtexWarehouse].some(x => x && !/^[\w.-]{1,100}$/.test(x))) return NextResponse.json({ error: "Pedido, banner o bodega inválidos." }, { status: 400, headers });
  try { return NextResponse.json(await traceOrder(banner, orderId, { moddoWarehouse, vtexWarehouse }), { headers }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "No fue posible consultar la trazabilidad." }, { status: 502, headers }); }
}
