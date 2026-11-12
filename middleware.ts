import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_SESSION_COOKIE,
  getDefaultPath,
  hasPermission,
  isAdminRole,
  requiredPermissionForPath,
  type AdminSession,
} from "@/lib/authTypes";
import { verifySessionTokenEdge } from "@/lib/authSessionEdge";

const PUBLIC_PAGE_PATHS = new Set(["/login"]);
const PUBLIC_API_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/session",
  "/api/auth/logout",
  "/api/meli/oauth/callback",
  "/api/internal/meli/sync",
]);

function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

function isStaticAsset(pathname: string) {
  return (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/favicon.ico"
  );
}

async function getLocalSession(request: NextRequest): Promise<AdminSession | null> {
  const secret = process.env.AUTH_SESSION_SECRET?.trim();
  if (!secret) return null;

  const token = request.cookies.get(AUTH_SESSION_COOKIE)?.value;
  if (!token) return null;

  return verifySessionTokenEdge(token, secret);
}

async function isWindowsAuthenticated(request: NextRequest) {
  const username = request.headers.get("x-windows-user")?.trim();
  if (!username) return false;

  const allowedRaw = process.env.WINDOWS_ADMIN_USERS?.trim();
  if (!allowedRaw) return true;

  const allowedUsers = allowedRaw
    .split(",")
    .map((item) => normalizeUsername(item))
    .filter(Boolean);

  return allowedUsers.includes(normalizeUsername(username));
}

function denyApi(message: string, status: number) {
  return NextResponse.json(
    {
      success: false,
      error: message,
    },
    { status },
  );
}

function redirectToLogin(request: NextRequest, pathname: string) {
  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") {
    loginUrl.searchParams.set("redirect", pathname);
  }
  return NextResponse.redirect(loginUrl);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  const provider = process.env.AUTH_PROVIDER?.trim().toLowerCase();
  const isPublicPage = PUBLIC_PAGE_PATHS.has(pathname);
  const isPublicApi = PUBLIC_API_PATHS.has(pathname);

  if (provider === "windows") {
    const authenticated = await isWindowsAuthenticated(request);
    if (isPublicPage || isPublicApi) {
      if (pathname === "/login" && authenticated) {
        return NextResponse.redirect(new URL("/", request.url));
      }
      return NextResponse.next();
    }
    if (!authenticated) {
      if (pathname.startsWith("/api/")) {
        return denyApi("No autenticado. Inicia sesion para continuar.", 401);
      }
      return redirectToLogin(request, pathname);
    }
    return NextResponse.next();
  }

  const session = await getLocalSession(request);

  if (isPublicPage || isPublicApi) {
    if (pathname === "/login" && session) {
      const redirectTo =
        request.nextUrl.searchParams.get("redirect") ||
        getDefaultPath(session.role, session.permissions);
      return NextResponse.redirect(new URL(redirectTo, request.url));
    }
    return NextResponse.next();
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return denyApi("No autenticado. Inicia sesion para continuar.", 401);
    }
    return redirectToLogin(request, pathname);
  }

  if (pathname.startsWith("/api/auth/users") && !isAdminRole(session.role)) {
    return denyApi("No tienes permiso para gestionar usuarios.", 403);
  }

  const requiredPermission = requiredPermissionForPath(pathname);
  if (requiredPermission && !hasPermission(session, requiredPermission)) {
    if (pathname.startsWith("/api/")) {
      return denyApi("No tienes permiso para este recurso.", 403);
    }
    const home = getDefaultPath(session.role, session.permissions);
    return NextResponse.redirect(new URL(home, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
