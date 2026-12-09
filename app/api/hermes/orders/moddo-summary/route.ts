import { NextRequest, NextResponse } from "next/server";
import { probeModdoOrders } from "@/lib/hermes/reconciliation";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    orders?: Array<{ banner?: string; orderId?: string }>;
  } | null;
  const orders = (body?.orders ?? [])
    .map((order) => ({ banner: String(order.banner ?? "").trim(), orderId: String(order.orderId ?? "").trim() }))
    .filter((order) => order.banner && order.orderId && order.orderId.length <= 100)
    .slice(0, 25);
  if (!orders.length) return NextResponse.json({ results: [] }, { headers: { "Cache-Control": "no-store" } });
  try {
    const results = await probeModdoOrders(orders);
    return NextResponse.json({ results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "MODDO no disponible." },
      { status: 502 },
    );
  }
}
