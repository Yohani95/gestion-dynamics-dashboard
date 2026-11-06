"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Loader2, UserCog, X } from "lucide-react";
import { useAdminSession } from "./AdminSessionContext";

type PermissionOption = { codigo: string; nombre: string };
type RoleOption = { codigo: string; nombre: string };
type UserRecord = {
  id: number;
  username: string;
  activo: boolean;
  role: string;
  permissions: string[];
  permissionsOverride: boolean;
};

const fieldClass =
  "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none ring-zinc-900/10 focus:ring-2";

export default function AccountSettingsButton() {
  const { isAdmin, refresh } = useAdminSession();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition-colors hover:bg-zinc-100"
        title={isAdmin ? "Cuenta y usuarios" : "Cambiar clave"}
        aria-label={isAdmin ? "Cuenta y usuarios" : "Cambiar clave"}
      >
        <UserCog className="h-4 w-4" />
      </button>
      {open ? (
        <AccountSettingsModal
          isAdmin={isAdmin}
          onClose={() => setOpen(false)}
          onRefreshSession={() => void refresh({ silent: true })}
        />
      ) : null}
    </>
  );
}

function AccountSettingsModal({
  isAdmin,
  onClose,
  onRefreshSession,
}: {
  isAdmin: boolean;
  onClose: () => void;
  onRefreshSession: () => void;
}) {
  const [tab, setTab] = useState<"password" | "users">(isAdmin ? "users" : "password");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const overlay = (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-6">
      <button
        type="button"
        className="absolute inset-0 bg-zinc-950/50 backdrop-blur-sm"
        aria-label="Cerrar"
        onClick={onClose}
      />
      <div className="relative my-auto flex max-h-[min(92dvh,42rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Cuenta
            </p>
            <h2 className="text-sm font-bold text-zinc-900">
              {isAdmin ? "Clave y usuarios" : "Cambiar clave"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isAdmin ? (
          <div className="flex gap-2 border-b border-zinc-200 px-4 py-2 sm:px-5">
            <button
              type="button"
              onClick={() => setTab("users")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                tab === "users" ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"
              }`}
            >
              Usuarios
            </button>
            <button
              type="button"
              onClick={() => setTab("password")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                tab === "password" ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"
              }`}
            >
              Mi clave
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {tab === "password" || !isAdmin ? (
            <PasswordForm onDone={onClose} />
          ) : (
            <UsersManager onRefreshSession={onRefreshSession} />
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(overlay, document.body);
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setOk(false);
    if (newPassword !== confirmPassword) {
      setError("La confirmacion no coincide.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !payload.success) {
        throw new Error(payload.error ?? "No fue posible cambiar la clave.");
      }
      setOk(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      window.setTimeout(onDone, 900);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Error al cambiar la clave.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="mx-auto max-w-md space-y-3" onSubmit={(event) => void onSubmit(event)}>
      <label className="block text-xs font-semibold text-zinc-600">
        Clave actual
        <input
          type="password"
          required
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          className={`mt-1 ${fieldClass}`}
        />
      </label>
      <label className="block text-xs font-semibold text-zinc-600">
        Nueva clave
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          className={`mt-1 ${fieldClass}`}
        />
      </label>
      <label className="block text-xs font-semibold text-zinc-600">
        Confirmar nueva clave
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          className={`mt-1 ${fieldClass}`}
        />
      </label>
      {error ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </p>
      ) : null}
      {ok ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
          Clave actualizada.
        </p>
      ) : null}
      <button
        type="submit"
        disabled={saving}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Guardar clave
      </button>
    </form>
  );
}

function UsersManager({ onRefreshSession }: { onRefreshSession: () => void }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [permissions, setPermissions] = useState<PermissionOption[]>([]);
  const [selectedId, setSelectedId] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState({
    username: "",
    password: "",
    role: "HERMES",
    activo: true,
    permissions: [] as string[],
  });

  const selected = useMemo(
    () => (typeof selectedId === "number" ? users.find((item) => item.id === selectedId) : null),
    [selectedId, users],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/users", { cache: "no-store" });
      const payload = (await response.json()) as {
        success?: boolean;
        error?: string;
        users?: UserRecord[];
        roles?: RoleOption[];
        permissions?: PermissionOption[];
      };
      if (!response.ok || !payload.success) {
        throw new Error(payload.error ?? "No fue posible cargar usuarios.");
      }
      setUsers(payload.users ?? []);
      setRoles(payload.roles ?? []);
      setPermissions(payload.permissions ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Error al cargar usuarios.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (selectedId === "new") {
      const hermes = permissions
        .filter((item) => item.codigo === "menu.hermes" || item.codigo === "hermes.operate")
        .map((item) => item.codigo);
      setDraft({
        username: "",
        password: "",
        role: "HERMES",
        activo: true,
        permissions: hermes.length > 0 ? hermes : ["menu.hermes", "hermes.operate"],
      });
      return;
    }
    if (selected) {
      setDraft({
        username: selected.username,
        password: "",
        role: selected.role,
        activo: selected.activo,
        permissions: selected.permissions,
      });
    }
  }, [permissions, selected, selectedId]);

  const togglePermission = (codigo: string) => {
    setDraft((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(codigo)
        ? prev.permissions.filter((item) => item !== codigo)
        : [...prev.permissions, codigo],
    }));
  };

  const applyRoleDefaults = (role: string) => {
    if (role === "ADMIN") {
      setDraft((prev) => ({
        ...prev,
        role,
        permissions: permissions.map((item) => item.codigo),
      }));
      return;
    }
    setDraft((prev) => ({
      ...prev,
      role,
      permissions: permissions
        .filter((item) => item.codigo === "menu.hermes" || item.codigo === "hermes.operate")
        .map((item) => item.codigo),
    }));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (selectedId === "new") {
        const response = await fetch("/api/auth/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: draft.username,
            password: draft.password,
            role: draft.role,
            activo: draft.activo,
            permissions: draft.permissions,
          }),
        });
        const payload = (await response.json()) as { success?: boolean; error?: string };
        if (!response.ok || !payload.success) {
          throw new Error(payload.error ?? "No fue posible crear el usuario.");
        }
      } else if (typeof selectedId === "number") {
        const response = await fetch(`/api/auth/users/${selectedId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role: draft.role,
            activo: draft.activo,
            permissions: draft.permissions,
            password: draft.password.trim() || undefined,
          }),
        });
        const payload = (await response.json()) as { success?: boolean; error?: string };
        if (!response.ok || !payload.success) {
          throw new Error(payload.error ?? "No fue posible guardar.");
        }
        onRefreshSession();
      }
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error al guardar.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        Cargando usuarios...
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setSelectedId("new")}
          className={`w-full rounded-xl px-3 py-2 text-left text-xs font-semibold ${
            selectedId === "new" ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-800 hover:bg-zinc-200"
          }`}
        >
          + Nuevo usuario
        </button>
        <div className="max-h-64 space-y-1 overflow-y-auto sm:max-h-80">
          {users.map((user) => {
            const active = selectedId === user.id;
            return (
              <button
                key={user.id}
                type="button"
                onClick={() => setSelectedId(user.id)}
                className={`w-full rounded-xl border px-3 py-2 text-left transition-colors ${
                  active
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-200 bg-zinc-50 text-zinc-950 hover:border-zinc-300 hover:bg-zinc-100"
                }`}
              >
                <p className="truncate text-sm font-semibold">{user.username}</p>
                <p className={`text-[11px] font-medium ${active ? "text-zinc-200" : "text-zinc-700"}`}>
                  {user.role}
                  {user.activo ? "" : " · inactivo"}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-zinc-200 p-3 sm:p-4">
        {selectedId == null ? (
          <p className="text-sm text-zinc-500">Elige un usuario o crea uno nuevo.</p>
        ) : (
          <>
            <label className="block text-xs font-semibold text-zinc-600">
              Usuario
              <input
                value={draft.username}
                disabled={selectedId !== "new"}
                onChange={(event) => setDraft((prev) => ({ ...prev, username: event.target.value }))}
                className={`mt-1 ${fieldClass} disabled:bg-zinc-50`}
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-600">
              {selectedId === "new" ? "Clave" : "Nueva clave (opcional)"}
              <input
                type="password"
                required={selectedId === "new"}
                minLength={selectedId === "new" ? 8 : undefined}
                value={draft.password}
                onChange={(event) => setDraft((prev) => ({ ...prev, password: event.target.value }))}
                className={`mt-1 ${fieldClass}`}
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-600">
              Rol
              <select
                value={draft.role}
                onChange={(event) => applyRoleDefaults(event.target.value)}
                className={`mt-1 ${fieldClass}`}
              >
                {roles.map((role) => (
                  <option key={role.codigo} value={role.codigo}>
                    {role.nombre}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700">
              <input
                type="checkbox"
                checked={draft.activo}
                onChange={(event) => setDraft((prev) => ({ ...prev, activo: event.target.checked }))}
              />
              Activo
            </label>
            <div>
              <p className="mb-2 text-xs font-semibold text-zinc-600">Permisos</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {permissions.map((permission) => (
                  <label
                    key={permission.codigo}
                    className="inline-flex items-start gap-2 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-700"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={draft.permissions.includes(permission.codigo)}
                      onChange={() => togglePermission(permission.codigo)}
                    />
                    <span>
                      {permission.nombre}
                      <span className="mt-0.5 block font-normal text-zinc-400">{permission.codigo}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            {error ? (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar
            </button>
          </>
        )}
      </div>
    </div>
  );
}
