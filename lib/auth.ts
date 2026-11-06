import bcrypt from "bcryptjs";
import type { NextRequest } from "next/server";
import { findDashboardAuthByUsername } from "@/lib/authDashboard";
import type { AdminSession, AuthenticatedUser, AuthProvider } from "@/lib/authTypes";
import {
  AUTH_SESSION_COOKIE,
  getDefaultPath,
  normalizeAuthUsername,
  resolvePermissions,
} from "@/lib/authTypes";
import {
  clearAdminSessionCookie,
  createLocalAdminSession,
  decodeSessionToken,
  setAdminSessionCookie,
} from "@/lib/authSession";

export type { AdminSession, AuthProvider } from "@/lib/authTypes";
export { AUTH_SESSION_COOKIE, AUTH_SESSION_TTL_SECONDS } from "@/lib/authTypes";
export {
  getDefaultPath,
  hasPermission,
  isAdminRole,
  PERMISSION,
} from "@/lib/authTypes";
export {
  clearAdminSessionCookie,
  createLocalAdminSession,
  setAdminSessionCookie,
} from "@/lib/authSession";

export function getAuthProvider(): AuthProvider {
  const raw = process.env.AUTH_PROVIDER?.trim().toLowerCase();
  return raw === "windows" ? "windows" : "local";
}

export async function authenticateLocalAdmin(
  username: string,
  password: string,
): Promise<AuthenticatedUser | null> {
  const record = await findDashboardAuthByUsername(username.trim());
  if (!record || !record.activo) return null;

  const passwordMatch = await bcrypt.compare(password, record.passwordHash);
  if (!passwordMatch) return null;

  return record.user;
}

async function getWindowsSessionFromRequest(
  request: NextRequest,
): Promise<AdminSession | null> {
  const username = request.headers.get("x-windows-user")?.trim();
  if (!username) return null;

  const record = await findDashboardAuthByUsername(username);
  if (!record || !record.activo) return null;

  const nowSeconds = Math.floor(Date.now() / 1000);
  return {
    username: record.user.username,
    role: record.user.role,
    permissions: resolvePermissions(record.user.role, record.user.permissions),
    provider: "windows",
    iat: nowSeconds,
    exp: nowSeconds + 8 * 60 * 60,
  };
}

export async function getAdminSessionFromRequest(
  request: NextRequest,
): Promise<AdminSession | null> {
  const provider = getAuthProvider();

  if (provider === "windows") {
    return getWindowsSessionFromRequest(request);
  }

  const token = request.cookies.get(AUTH_SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    return decodeSessionToken(token);
  } catch {
    return null;
  }
}

export async function hydrateLocalSessionFromDatabase(
  session: AdminSession | null,
): Promise<AdminSession | null> {
  if (!session) return null;
  const record = await findDashboardAuthByUsername(session.username);
  if (!record || !record.activo) return null;
  return {
    ...session,
    username: record.user.username,
    role: record.user.role,
    permissions: resolvePermissions(record.user.role, record.user.permissions),
  };
}

export function toPublicSession(session: AdminSession | null) {
  if (!session) {
    return {
      authenticated: false as const,
      username: null,
      role: null,
      permissions: [] as string[],
      defaultPath: "/login",
      expiresAt: null,
      provider: getAuthProvider(),
    };
  }

  const permissions = resolvePermissions(session.role, session.permissions);
  return {
    authenticated: true as const,
    username: session.username,
    role: session.role,
    permissions,
    defaultPath: getDefaultPath(session.role, permissions),
    expiresAt: new Date(session.exp * 1000).toISOString(),
    provider: session.provider,
  };
}

export { normalizeAuthUsername };
