import { NextRequest, NextResponse } from "next/server";
import { getBannerConfigs } from "@/lib/hermes/config";
import { getSantiagoDaySlice } from "@/lib/hermes/providers";
import { reconcileOrders } from "@/lib/hermes/reconciliation";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
  const defaultFrom = new Date(`${today}T12:00:00Z`);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 6);
  const from = request.nextUrl.searchParams.get("from") || defaultFrom.toISOString().slice(0, 10);
  const to = request.nextUrl.searchParams.get("to") || today;
  const requested = request.nextUrl.searchParams.getAll("banner").flatMap((value) => value.split(",")).filter(Boolean).map((value) => value.toUpperCase());
  const banners = requested.length ? requested : getBannerConfigs().filter((item) => item.vtexAccount).map((item) => item.bannerCode);
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || days < 1 || days > 30) {
    return NextResponse.json({ error: "El rango debe contener entre 1 y 30 días." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const partRaw = request.nextUrl.searchParams.get("part");
  const partsRaw = request.nextUrl.searchParams.get("parts");
  let bounds: { fromIso: string; toIso: string } | undefined;
  if (partRaw != null || partsRaw != null) {
    const parts = Number(partsRaw ?? "6");
    const part = Number(partRaw ?? "0");
    if (from !== to || !Number.isInteger(parts) || parts < 1 || parts > 24 || !Number.isInteger(part) || part < 0 || part >= parts) {
      return NextResponse.json({ error: "Tramo de horario inválido." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    bounds = getSantiagoDaySlice(from, part, parts);
  }
  try {
    return NextResponse.json(await reconcileOrders(from, to, banners, bounds), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible conciliar los pedidos.";
    return NextResponse.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
