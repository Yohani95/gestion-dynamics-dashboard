import { NextRequest, NextResponse } from "next/server";
import { compareStockByEans } from "@/lib/hermes/stockCompare";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const bannerCode = request.nextUrl.searchParams.get("bannerCode") || "THELINE";
  const eans = request.nextUrl.searchParams
    .getAll("ean")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
  const skus = request.nextUrl.searchParams
    .getAll("sku")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);

  if (!eans.length && !skus.length) {
    return NextResponse.json(
      { error: "Envía uno o más EAN (?ean=...) y/o SKU (?sku=...)." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const items = await compareStockByEans(eans.slice(0, 80), bannerCode, skus.slice(0, 80));
    const withDiff = items.filter((item) => item.diff !== 0).length;
    const stores = [...new Set(items.map((item) => item.store))];
    const entities = [...new Set(items.map((item) => item.entityLabel))];
    return NextResponse.json(
      {
        bannerCode,
        eanCount: eans.length,
        skuCount: skus.length,
        rowCount: items.length,
        storeCount: stores.length,
        stores,
        entities,
        differences: withDiff,
        items,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "No fue posible consultar stock.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
