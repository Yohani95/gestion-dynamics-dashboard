import { NextRequest, NextResponse } from "next/server";
import { getHermesPayloads } from "@/lib/hermes/database";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const queueItemId = request.nextUrl.searchParams.get("queueItemId");
  if (!queueItemId) return NextResponse.json({ error: "Falta queueItemId." }, { status: 400 });
  try { return NextResponse.json(await getHermesPayloads(queueItemId), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : `No se pudo leer ${runId}.` }, { status: 502 }); }
}
