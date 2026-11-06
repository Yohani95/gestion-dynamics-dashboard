import { NextRequest, NextResponse } from "next/server";
import {
  createLocalAdminSession,
  getAdminSessionFromRequest,
  isAdminRole,
  setAdminSessionCookie,
} from "@/lib/auth";
import { findDashboardAuthByUsername, updateDashboardUser } from "@/lib/authDashboard";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const session = await getAdminSessionFromRequest(request);
  if (!session || !isAdminRole(session.role)) {
    return NextResponse.json(
      { success: false, error: "No tienes permiso para gestionar usuarios." },
      { status: 403 },
    );
  }

  const { userId: rawId } = await params;
  const userId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(userId) || userId <= 0) {
    return NextResponse.json({ success: false, error: "Usuario invalido." }, { status: 400 });
  }

  let body: {
    role?: string;
    permissions?: string[];
    activo?: boolean;
    password?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "JSON invalido." }, { status: 400 });
  }

  try {
    const user = await updateDashboardUser(userId, body);
    const payload: Record<string, unknown> = { success: true, user };
    const response = NextResponse.json(payload);

    if (user.username.toLowerCase() === session.username.toLowerCase()) {
      const fresh = await findDashboardAuthByUsername(user.username);
      if (fresh?.user) {
        const nextSession = createLocalAdminSession(fresh.user);
        setAdminSessionCookie(response, nextSession);
      }
    }

    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible actualizar el usuario.";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
