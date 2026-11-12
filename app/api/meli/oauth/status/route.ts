import { NextRequest, NextResponse } from "next/server";
import { requireMeliViewer } from "@/lib/meli/authz";
import { getConnectionStatuses } from "@/lib/meli/database";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await requireMeliViewer(request);
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  try {
    return NextResponse.json({ accounts: await getConnectionStatuses(), canManage: session.role === "ADMIN" || session.permissions.includes("meli.manage_connection") }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No fue posible consultar la conexion." }, { status: 500 });
  }
}
