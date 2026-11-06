import { NextRequest, NextResponse } from "next/server";
import { isPickingBanner, PICKING_BANNERS, type PickingBannerCode } from "@/lib/hermes/pickingTypes";
import { loadStorePicking } from "@/lib/hermes/storePicking";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const noStore = { "Cache-Control": "no-store" };

function santiagoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
}

export async function GET(request: NextRequest) {
  const today = santiagoToday();
  const defaultFrom = new Date(`${today}T12:00:00Z`);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 6);
  const from = request.nextUrl.searchParams.get("from") || defaultFrom.toISOString().slice(0, 10);
  const to = request.nextUrl.searchParams.get("to") || today;
  const requested = request.nextUrl.searchParams
    .getAll("banner")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().toUpperCase())
    .filter((value) => value && value !== "ALL");
  const unknown = requested.filter((value) => !isPickingBanner(value));
  if (unknown.length) {
    return NextResponse.json({ error: "Banner de pickeo no reconocido." }, { status: 400, headers: noStore });
  }
  const banners: PickingBannerCode[] = requested.length
    ? requested.filter(isPickingBanner)
    : PICKING_BANNERS.map((item) => item.code);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: "El rango de fechas no es válido." }, { status: 400, headers: noStore });
  }
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days < 1 || days > 30) {
    return NextResponse.json({ error: "El rango debe contener entre 1 y 30 días." }, { status: 400, headers: noStore });
  }

  try {
    return NextResponse.json(await loadStorePicking(from, to, banners), { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible consultar el pickeo.";
    return NextResponse.json({ error: message }, { status: 502, headers: noStore });
  }
}
