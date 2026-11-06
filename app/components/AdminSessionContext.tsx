"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { hasPermission as sessionHasPermission, isAdminRole } from "@/lib/authTypes";

type SessionPayload = {
  success?: boolean;
  authenticated?: boolean;
  username?: string | null;
  role?: string | null;
  permissions?: string[] | null;
  defaultPath?: string | null;
  expiresAt?: string | null;
  provider?: string;
  error?: string;
};

type AdminSessionContextValue = {
  loading: boolean;
  authenticated: boolean;
  isAdmin: boolean;
  username: string | null;
  role: string | null;
  permissions: string[];
  defaultPath: string;
  expiresAt: string | null;
  provider: string;
  error: string | null;
  hasPermission: (code: string) => boolean;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
  login: (
    username: string,
    password: string,
  ) => Promise<{ success: boolean; error?: string; defaultPath?: string }>;
  logout: () => Promise<void>;
};

const AdminSessionContext = createContext<AdminSessionContextValue | undefined>(undefined);

function normalizeSession(payload: SessionPayload) {
  return {
    authenticated: Boolean(payload.authenticated),
    username: payload.username ?? null,
    role: payload.role ?? null,
    permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
    defaultPath: payload.defaultPath || "/",
    expiresAt: payload.expiresAt ?? null,
    provider: payload.provider ?? "local",
  };
}

export function AdminSessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [defaultPath, setDefaultPath] = useState("/");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [provider, setProvider] = useState("local");
  const [error, setError] = useState<string | null>(null);

  const applyPayload = useCallback((payload: SessionPayload) => {
    const normalized = normalizeSession(payload);
    setAuthenticated(normalized.authenticated);
    setUsername(normalized.username);
    setRole(normalized.role);
    setPermissions(normalized.permissions);
    setDefaultPath(normalized.defaultPath);
    setExpiresAt(normalized.expiresAt);
    setProvider(normalized.provider);
  }, []);

  const refresh = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const response = await fetch("/api/auth/session", {
          method: "GET",
          cache: "no-store",
        });

        const payload = (await response.json()) as SessionPayload;
        if (!response.ok) {
          throw new Error(payload.error ?? "No fue posible obtener la sesion.");
        }

        applyPayload(payload);
      } catch (requestError) {
        const message =
          requestError instanceof Error
            ? requestError.message
            : "Error inesperado al consultar sesion.";
        setError(message);
        setAuthenticated(false);
        setUsername(null);
        setRole(null);
        setPermissions([]);
        setDefaultPath("/login");
        setExpiresAt(null);
      } finally {
        if (!options?.silent) {
          setLoading(false);
        }
      }
    },
    [applyPayload],
  );

  const login = useCallback(
    async (user: string, password: string) => {
      setError(null);
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ username: user, password }),
      });

      const payload = (await response.json()) as SessionPayload;
      if (!response.ok || !payload.authenticated) {
        const message = payload.error ?? "No fue posible iniciar sesion.";
        setError(message);
        return {
          success: false,
          error: message,
        };
      }

      applyPayload(payload);
      setLoading(false);
      return {
        success: true,
        defaultPath: typeof payload.defaultPath === "string" ? payload.defaultPath : "/",
      };
    },
    [applyPayload],
  );

  const logout = useCallback(async () => {
    setError(null);
    await fetch("/api/auth/logout", {
      method: "POST",
    });

    setAuthenticated(false);
    setUsername(null);
    setRole(null);
    setPermissions([]);
    setDefaultPath("/login");
    setExpiresAt(null);
    window.location.assign("/login");
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasPermission = useCallback(
    (code: string) =>
      sessionHasPermission(
        {
          role,
          permissions,
        },
        code,
      ),
    [permissions, role],
  );

  const value = useMemo<AdminSessionContextValue>(
    () => ({
      loading,
      authenticated,
      isAdmin: authenticated && isAdminRole(role),
      username,
      role,
      permissions,
      defaultPath,
      expiresAt,
      provider,
      error,
      hasPermission,
      refresh,
      login,
      logout,
    }),
    [
      authenticated,
      defaultPath,
      error,
      expiresAt,
      hasPermission,
      loading,
      login,
      logout,
      permissions,
      provider,
      refresh,
      role,
      username,
    ],
  );

  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>;
}

export function useAdminSession() {
  const context = useContext(AdminSessionContext);
  if (!context) {
    throw new Error("useAdminSession debe usarse dentro de AdminSessionProvider");
  }
  return context;
}
