import "server-only";
import type { NextRequest } from "next/server";
import { getAdminSessionFromRequest, hasPermission, isAdminRole, PERMISSION } from "@/lib/auth";

export async function requireMeliViewer(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  if (!session || (!isAdminRole(session.role) && !hasPermission(session, PERMISSION.MENU_MELI_RETURNS))) {
    return null;
  }
  return session;
}

export async function requireMeliManager(request: NextRequest) {
  const session = await getAdminSessionFromRequest(request);
  if (!session || (!isAdminRole(session.role) && !hasPermission(session, PERMISSION.MELI_MANAGE_CONNECTION))) {
    return null;
  }
  return session;
}
