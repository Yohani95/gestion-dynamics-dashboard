import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest, isAdminRole } from "@/lib/auth";
import {
  createDashboardUser,
  listDashboardPermissionOptions,
  listDashboardRoleOptions,
  listDashboardUsers,
} from "@/lib/authDashboard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  if (!session || !isAdminRole(session.role)) {
    return NextResponse.json(
      { success: false, error: "No tienes permiso para gestionar usuarios." },
      { status: 403 },
    );
  }

  try {
    const [users, roles, permissions] = await Promise.all([
      listDashboardUsers(),
      listDashboardRoleOptions(),
      listDashboardPermissionOptions(),
    ]);
    return NextResponse.json({ success: true, users, roles, permissions });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible listar usuarios.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  if (!session || !isAdminRole(session.role)) {
    return NextResponse.json(
      { success: false, error: "No tienes permiso para gestionar usuarios." },
      { status: 403 },
    );
  }

  let body: {
    username?: string;
    password?: string;
    role?: string;
    permissions?: string[];
    activo?: boolean;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "JSON invalido." }, { status: 400 });
  }

  try {
    const user = await createDashboardUser({
      username: body.username ?? "",
      password: body.password ?? "",
      role: body.role ?? "HERMES",
      permissions: body.permissions,
      activo: body.activo,
    });
    return NextResponse.json({ success: true, user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible crear el usuario.";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
