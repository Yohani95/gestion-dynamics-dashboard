export type AuthProvider = "local" | "windows";

export const AUTH_SESSION_TTL_SECONDS = 8 * 60 * 60;
export const AUTH_SESSION_COOKIE = "gd_admin_session";

export const PERMISSION = {
  MENU_INICIO: "menu.inicio",
  MENU_VENTAS: "menu.ventas",
  MENU_HERMES: "menu.hermes",
  MENU_MELI_RETURNS: "menu.meli_returns",
  MENU_TRANSFERENCIAS: "menu.transferencias",
  MENU_ADVANCED: "menu.advanced",
  HERMES_OPERATE: "hermes.operate",
  MELI_MANAGE_CONNECTION: "meli.manage_connection",
} as const;

export type PermissionCode = (typeof PERMISSION)[keyof typeof PERMISSION];

export const ALL_PERMISSION_CODES: PermissionCode[] = [
  PERMISSION.MENU_INICIO,
  PERMISSION.MENU_VENTAS,
  PERMISSION.MENU_HERMES,
  PERMISSION.MENU_MELI_RETURNS,
  PERMISSION.MENU_TRANSFERENCIAS,
  PERMISSION.MENU_ADVANCED,
  PERMISSION.HERMES_OPERATE,
  PERMISSION.MELI_MANAGE_CONNECTION,
];

export const MENU_HOME_PATHS: Array<{ permission: PermissionCode; path: string }> = [
  { permission: PERMISSION.MENU_INICIO, path: "/" },
  { permission: PERMISSION.MENU_HERMES, path: "/integraciones/hermes" },
  { permission: PERMISSION.MENU_MELI_RETURNS, path: "/integraciones/mercadolibre/devoluciones" },
  { permission: PERMISSION.MENU_VENTAS, path: "/ventas" },
  { permission: PERMISSION.MENU_TRANSFERENCIAS, path: "/transferencias" },
  { permission: PERMISSION.MENU_ADVANCED, path: "/advanced/jobs" },
];

export type AdminSession = {
  username: string;
  role: string;
  permissions: string[];
  provider: AuthProvider;
  iat: number;
  exp: number;
};

export type AuthenticatedUser = {
  username: string;
  role: string;
  permissions: string[];
};

export function normalizeAuthUsername(value: string) {
  return value.trim().toLowerCase();
}

export function isAdminRole(role: string | null | undefined) {
  return (role ?? "").trim().toUpperCase() === "ADMIN";
}

export function hasPermission(
  session: { role?: string | null; permissions?: string[] | null } | null | undefined,
  code: string,
) {
  if (!session) return false;
  return (session.permissions ?? []).includes(code);
}

export function resolvePermissions(role: string, permissions: string[]) {
  const unique = [...new Set(permissions.filter(Boolean))];
  if (unique.length > 0) return unique;
  if (isAdminRole(role)) return [...ALL_PERMISSION_CODES];
  return unique;
}

export function getDefaultPath(role: string, permissions: string[]) {
  const resolved = resolvePermissions(role, permissions);
  for (const item of MENU_HOME_PATHS) {
    if (resolved.includes(item.permission)) return item.path;
  }
  return "/login";
}

type RoutePermissionRule = {
  prefixes: string[];
  permission: PermissionCode;
};

const ROUTE_PERMISSION_RULES: RoutePermissionRule[] = [
  {
    prefixes: ["/integraciones/hermes", "/api/hermes"],
    permission: PERMISSION.MENU_HERMES,
  },
  {
    prefixes: ["/integraciones/mercadolibre", "/api/meli"],
    permission: PERMISSION.MENU_MELI_RETURNS,
  },
  {
    prefixes: ["/ventas", "/api/documento", "/api/documentos", "/api/dynamics"],
    permission: PERMISSION.MENU_VENTAS,
  },
  {
    prefixes: ["/transferencias", "/api/transferencias"],
    permission: PERMISSION.MENU_TRANSFERENCIAS,
  },
  {
    prefixes: ["/advanced", "/api/advanced"],
    permission: PERMISSION.MENU_ADVANCED,
  },
  {
    prefixes: ["/api/dashboard", "/api/resumen-estados", "/api/empresas"],
    permission: PERMISSION.MENU_INICIO,
  },
];

export function requiredPermissionForPath(pathname: string): PermissionCode | null {
  for (const rule of ROUTE_PERMISSION_RULES) {
    if (rule.prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      return rule.permission;
    }
  }
  if (pathname === "/") {
    return PERMISSION.MENU_INICIO;
  }
  return null;
}
