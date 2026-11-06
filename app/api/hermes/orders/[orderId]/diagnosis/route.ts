import { NextRequest, NextResponse } from "next/server";
import { getBannerConfig } from "@/lib/hermes/config";
import { diagnoseOrder } from "@/lib/hermes/orderDiagnosis";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const { orderId: rawOrderId } = await params;
  const orderId = rawOrderId.trim();
  const banner = (request.nextUrl.searchParams.get("banner") || "THELINE").toUpperCase();

  if (!orderId || orderId.length > 100) {
    return NextResponse.json(
      { error: "El número de pedido es obligatorio y debe tener hasta 100 caracteres." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!getBannerConfig(banner)) {
    return NextResponse.json(
      { error: "Banner inválido." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    return NextResponse.json(await diagnoseOrder(banner, orderId), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No fue posible diagnosticar el pedido.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
