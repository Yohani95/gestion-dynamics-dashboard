import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { updateOwnPassword } from "@/lib/authDashboard";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { success: false, error: "No autenticado." },
      { status: 401 },
    );
  }

  let body: { currentPassword?: string; newPassword?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "JSON invalido." }, { status: 400 });
  }

  const currentPassword = body.currentPassword ?? "";
  const newPassword = body.newPassword ?? "";
  if (!currentPassword || !newPassword) {
    return NextResponse.json(
      { success: false, error: "Clave actual y nueva son obligatorias." },
      { status: 400 },
    );
  }

  try {
    await updateOwnPassword(session.username, currentPassword, newPassword);
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible cambiar la clave.";
    const status = /no es correcta/i.test(message) ? 401 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
