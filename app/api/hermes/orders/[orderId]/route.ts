import { NextRequest, NextResponse } from "next/server";
import { getBannerConfig } from "@/lib/hermes/config";
import { getDynamicsOrder, getFulfillmentOrder, getHermesOrder, getSatOrder, getVtexOrder } from "@/lib/hermes/providers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const banner = request.nextUrl.searchParams.get("banner") || "THELINE";
  const config = getBannerConfig(banner);
  if (!config) return NextResponse.json({ error: "Banner inválido." }, { status: 400 });
  const results = await Promise.allSettled([
    getVtexOrder(config, orderId), getHermesOrder(config, orderId), getSatOrder(config, orderId),
    getDynamicsOrder(config, orderId), getFulfillmentOrder(config, orderId),
  ]);
  const names = ["vtex", "hermes", "sat", "dynamics", "fulfillment"] as const;
  const sources = Object.fromEntries(results.map((result, index) => [names[index], result.status === "fulfilled" ? { status: result.value ? "present" : "missing", order: result.value } : { status: "unavailable", error: result.reason instanceof Error ? result.reason.message : "Fuente no disponible." }])) as Record<string, unknown>;
  return NextResponse.json({ banner, orderId, sources }, { headers: { "Cache-Control": "no-store" } });
}
