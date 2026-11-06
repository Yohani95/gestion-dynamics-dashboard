import { NextRequest, NextResponse } from "next/server";
import { resolveHermesBannerCode } from "@/lib/hermes/config";
import { getHermesStockDispatches } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const bannerCode = resolveHermesBannerCode(request.nextUrl.searchParams.get("bannerCode") || "");
  const eans = request.nextUrl.searchParams.getAll("ean").map((value) => value.trim()).filter(Boolean);
  const days = Number(request.nextUrl.searchParams.get("days") || "7");
  if (!bannerCode) {
    return NextResponse.json({ error: "bannerCode es obligatorio." }, { status: 400 });
  }
  if (!eans.length) {
    return NextResponse.json({ items: [], stockSentSuccessfully: false }, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const items = await getHermesStockDispatches(bannerCode, eans, days);
    return NextResponse.json(
      {
        items,
        stockSentSuccessfully: items.some((item) => item.successful),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "HERMES no disponible." },
      { status: 502 },
    );
  }
}
