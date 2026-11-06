import bcrypt from "bcryptjs";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import type { AuthenticatedUser } from "@/lib/authTypes";
import { ALL_PERMISSION_CODES, isAdminRole, resolvePermissions } from "@/lib/authTypes";

type AuthRow = {
  Username: string;
  PasswordHash: string;
  Activo: boolean | number;
  RolCodigo: string | null;
  PermisoCodigo: string | null;
  CustomPermisoCodigo: string | null;
};

export type DashboardPermissionOption = {
  codigo: string;
  nombre: string;
};

export type DashboardRoleOption = {
  codigo: string;
  nombre: string;
};

export type DashboardUserRecord = {
  id: number;
  username: string;
  activo: boolean;
  role: string;
  permissions: string[];
  permissionsOverride: boolean;
};

function pickPrimaryRole(roles: string[]) {
  const unique = [...new Set(roles.filter(Boolean))];
  if (unique.some((role) => role.toUpperCase() === "ADMIN")) return "ADMIN";
  return unique[0] ?? "USER";
}

function samePermissionSet(left: string[], right: string[]) {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function wrapAuthError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/Invalid object name|Ges_DashUsuario/i.test(message)) {
    throw new Error(
      "Tablas de auth no encontradas. Ejecuta scripts/sql/Ges_DashAuth.sql en la BD Gestion.",
    );
  }
  throw error instanceof Error ? error : new Error(message);
}

function mapAuthRows(rows: AuthRow[]): {
  username: string;
  passwordHash: string;
  activo: boolean;
  user: AuthenticatedUser;
} | null {
  if (rows.length === 0) return null;
  const username = rows[0].Username;
  const passwordHash = rows[0].PasswordHash;
  const activo = Boolean(rows[0].Activo);
  const roles = rows.map((row) => row.RolCodigo).filter((value): value is string => Boolean(value));
  const rolePerms = rows
    .map((row) => row.PermisoCodigo)
    .filter((value): value is string => Boolean(value));
  const customPerms = rows
    .map((row) => row.CustomPermisoCodigo)
    .filter((value): value is string => Boolean(value));
  const role = pickPrimaryRole(roles);
  const permissions = resolvePermissions(
    role,
    customPerms.length > 0 ? customPerms : rolePerms,
  );
  return {
    username,
    passwordHash,
    activo,
    user: {
      username,
      role,
      permissions,
    },
  };
}

async function loadAuthRows(username: string) {
  const pool = await getPool();
  const request = pool.request();
  request.input("username", sql.NVarChar(120), username.trim());
  const result = await request.query<AuthRow>(
    prefixSqlBatch(`
      SELECT
        u.Username,
        u.PasswordHash,
        u.Activo,
        r.Codigo AS RolCodigo,
        p.Codigo AS PermisoCodigo,
        cp.Codigo AS CustomPermisoCodigo
      FROM dbo.Ges_DashUsuario u
      LEFT JOIN dbo.Ges_DashUsuarioRol ur ON ur.UsuarioId = u.Id
      LEFT JOIN dbo.Ges_DashRol r ON r.Id = ur.RolId
      LEFT JOIN dbo.Ges_DashRolPermiso rp ON rp.RolId = r.Id
      LEFT JOIN dbo.Ges_DashPermiso p ON p.Id = rp.PermisoId
      LEFT JOIN dbo.Ges_DashUsuarioPermiso up ON up.UsuarioId = u.Id
      LEFT JOIN dbo.Ges_DashPermiso cp ON cp.Id = up.PermisoId
      WHERE LOWER(u.Username) = LOWER(@username)
    `),
  );
  return result.recordset;
}

export async function findDashboardAuthByUsername(username: string) {
  try {
    return mapAuthRows(await loadAuthRows(username));
  } catch (error) {
    wrapAuthError(error);
  }
}

async function getRoleId(pool: sql.ConnectionPool, roleCodigo: string) {
  const role = await pool
    .request()
    .input("codigo", sql.NVarChar(40), roleCodigo)
    .query<{ Id: number }>(
      prefixSqlBatch(`SELECT Id FROM dbo.Ges_DashRol WHERE Codigo = @codigo`),
    );
  const roleId = role.recordset[0]?.Id;
  if (!roleId) {
    throw new Error(`Rol ${roleCodigo} no existe.`);
  }
  return roleId;
}

async function roleDefaultPermissions(pool: sql.ConnectionPool, roleCodigo: string) {
  if (isAdminRole(roleCodigo)) return [...ALL_PERMISSION_CODES];
  const result = await pool
    .request()
    .input("codigo", sql.NVarChar(40), roleCodigo)
    .query<{ Codigo: string }>(
      prefixSqlBatch(`
        SELECT p.Codigo
        FROM dbo.Ges_DashRol r
        INNER JOIN dbo.Ges_DashRolPermiso rp ON rp.RolId = r.Id
        INNER JOIN dbo.Ges_DashPermiso p ON p.Id = rp.PermisoId
        WHERE r.Codigo = @codigo
      `),
    );
  return result.recordset.map((row) => row.Codigo);
}

async function countActiveAdmins(pool: sql.ConnectionPool, exceptUserId?: number) {
  const request = pool.request();
  if (exceptUserId != null) {
    request.input("exceptId", sql.Int, exceptUserId);
  }
  const result = await request.query<{ Total: number }>(
    prefixSqlBatch(`
      SELECT COUNT(DISTINCT u.Id) AS Total
      FROM dbo.Ges_DashUsuario u
      INNER JOIN dbo.Ges_DashUsuarioRol ur ON ur.UsuarioId = u.Id
      INNER JOIN dbo.Ges_DashRol r ON r.Id = ur.RolId
      WHERE u.Activo = 1
        AND r.Codigo = N'ADMIN'
        ${exceptUserId != null ? "AND u.Id <> @exceptId" : ""}
    `),
  );
  return Number(result.recordset[0]?.Total ?? 0);
}

async function replaceUserRole(pool: sql.ConnectionPool, userId: number, roleCodigo: string) {
  const roleId = await getRoleId(pool, roleCodigo);
  await pool.request().input("usuarioId", sql.Int, userId).query(
    prefixSqlBatch(`DELETE FROM dbo.Ges_DashUsuarioRol WHERE UsuarioId = @usuarioId`),
  );
  await pool
    .request()
    .input("usuarioId", sql.Int, userId)
    .input("rolId", sql.Int, roleId)
    .query(
      prefixSqlBatch(`
        INSERT INTO dbo.Ges_DashUsuarioRol (UsuarioId, RolId)
        VALUES (@usuarioId, @rolId)
      `),
    );
}

async function replaceUserPermissions(
  pool: sql.ConnectionPool,
  userId: number,
  roleCodigo: string,
  permissions: string[] | undefined,
) {
  const defaults = await roleDefaultPermissions(pool, roleCodigo);
  const next = Array.isArray(permissions)
    ? [...new Set(permissions.filter(Boolean))]
    : defaults;
  const inherit = samePermissionSet(next, defaults);

  await pool.request().input("usuarioId", sql.Int, userId).query(
    prefixSqlBatch(`DELETE FROM dbo.Ges_DashUsuarioPermiso WHERE UsuarioId = @usuarioId`),
  );

  if (inherit) return;

  for (const codigo of next) {
    await pool
      .request()
      .input("usuarioId", sql.Int, userId)
      .input("codigo", sql.NVarChar(80), codigo)
      .query(
        prefixSqlBatch(`
          INSERT INTO dbo.Ges_DashUsuarioPermiso (UsuarioId, PermisoId)
          SELECT @usuarioId, p.Id
          FROM dbo.Ges_DashPermiso p
          WHERE p.Codigo = @codigo
        `),
      );
  }
}

export async function listDashboardPermissionOptions(): Promise<DashboardPermissionOption[]> {
  try {
    const pool = await getPool();
    const result = await pool.request().query<DashboardPermissionOption>(
      prefixSqlBatch(`
        SELECT Codigo AS codigo, Nombre AS nombre
        FROM dbo.Ges_DashPermiso
        ORDER BY Id
      `),
    );
    return result.recordset;
  } catch (error) {
    wrapAuthError(error);
  }
}

export async function listDashboardRoleOptions(): Promise<DashboardRoleOption[]> {
  try {
    const pool = await getPool();
    const result = await pool.request().query<DashboardRoleOption>(
      prefixSqlBatch(`
        SELECT Codigo AS codigo, Nombre AS nombre
        FROM dbo.Ges_DashRol
        ORDER BY Id
      `),
    );
    return result.recordset;
  } catch (error) {
    wrapAuthError(error);
  }
}

export async function listDashboardUsers(): Promise<DashboardUserRecord[]> {
  try {
    const pool = await getPool();
    const users = await pool.request().query<{
      Id: number;
      Username: string;
      Activo: boolean | number;
    }>(
      prefixSqlBatch(`
        SELECT Id, Username, Activo
        FROM dbo.Ges_DashUsuario
        ORDER BY Username
      `),
    );

    const items: DashboardUserRecord[] = [];
    for (const row of users.recordset) {
      const mapped = mapAuthRows(await loadAuthRows(row.Username));
      const custom = await pool
        .request()
        .input("usuarioId", sql.Int, row.Id)
        .query<{ Total: number }>(
          prefixSqlBatch(`
            SELECT COUNT(*) AS Total
            FROM dbo.Ges_DashUsuarioPermiso
            WHERE UsuarioId = @usuarioId
          `),
        );
      items.push({
        id: row.Id,
        username: row.Username,
        activo: Boolean(row.Activo),
        role: mapped?.user.role ?? "USER",
        permissions: mapped?.user.permissions ?? [],
        permissionsOverride: Number(custom.recordset[0]?.Total ?? 0) > 0,
      });
    }
    return items;
  } catch (error) {
    wrapAuthError(error);
  }
}

export async function createDashboardUser(input: {
  username: string;
  password: string;
  role: string;
  permissions?: string[];
  activo?: boolean;
}) {
  const username = input.username.trim();
  if (!username) throw new Error("El usuario es obligatorio.");
  if (!input.password || input.password.length < 8) {
    throw new Error("La clave debe tener al menos 8 caracteres.");
  }
  const role = input.role.trim().toUpperCase();
  try {
    const pool = await getPool();
    const existing = await findDashboardAuthByUsername(username);
    if (existing) throw new Error("Ese usuario ya existe.");

    const passwordHash = await bcrypt.hash(input.password, 12);
    const inserted = await pool
      .request()
      .input("username", sql.NVarChar(120), username)
      .input("passwordHash", sql.NVarChar(200), passwordHash)
      .input("activo", sql.Bit, input.activo === false ? 0 : 1)
      .query<{ Id: number }>(
        prefixSqlBatch(`
          INSERT INTO dbo.Ges_DashUsuario (Username, PasswordHash, Activo)
          OUTPUT INSERTED.Id
          VALUES (@username, @passwordHash, @activo)
        `),
      );
    const userId = inserted.recordset[0].Id;
    await replaceUserRole(pool, userId, role);
    await replaceUserPermissions(pool, userId, role, input.permissions);
    const users = await listDashboardUsers();
    return users.find((item) => item.id === userId)!;
  } catch (error) {
    wrapAuthError(error);
  }
}

export async function updateDashboardUser(
  userId: number,
  input: {
    role?: string;
    permissions?: string[];
    activo?: boolean;
    password?: string;
  },
) {
  try {
    const pool = await getPool();
    const current = await pool
      .request()
      .input("id", sql.Int, userId)
      .query<{ Username: string; Activo: boolean | number }>(
        prefixSqlBatch(`SELECT Username, Activo FROM dbo.Ges_DashUsuario WHERE Id = @id`),
      );
    const row = current.recordset[0];
    if (!row) throw new Error("Usuario no encontrado.");

    const mapped = mapAuthRows(await loadAuthRows(row.Username));
    const nextRole = (input.role ?? mapped?.user.role ?? "USER").trim().toUpperCase();
    const nextActivo = input.activo ?? Boolean(row.Activo);

    if ((isAdminRole(mapped?.user.role) && (!nextActivo || !isAdminRole(nextRole)))) {
      const remaining = await countActiveAdmins(pool, userId);
      if (remaining < 1) {
        throw new Error("Debe quedar al menos un administrador activo.");
      }
    }

    if (typeof input.password === "string" && input.password.length > 0) {
      if (input.password.length < 8) {
        throw new Error("La clave debe tener al menos 8 caracteres.");
      }
      const passwordHash = await bcrypt.hash(input.password, 12);
      await pool
        .request()
        .input("id", sql.Int, userId)
        .input("passwordHash", sql.NVarChar(200), passwordHash)
        .query(
          prefixSqlBatch(`
            UPDATE dbo.Ges_DashUsuario
            SET PasswordHash = @passwordHash, UpdatedAt = SYSUTCDATETIME()
            WHERE Id = @id
          `),
        );
    }

    await pool
      .request()
      .input("id", sql.Int, userId)
      .input("activo", sql.Bit, nextActivo ? 1 : 0)
      .query(
        prefixSqlBatch(`
          UPDATE dbo.Ges_DashUsuario
          SET Activo = @activo, UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @id
        `),
      );

    await replaceUserRole(pool, userId, nextRole);
    await replaceUserPermissions(pool, userId, nextRole, input.permissions);

    const users = await listDashboardUsers();
    return users.find((item) => item.id === userId)!;
  } catch (error) {
    wrapAuthError(error);
  }
}

export async function updateOwnPassword(
  username: string,
  currentPassword: string,
  newPassword: string,
) {
  if (!newPassword || newPassword.length < 8) {
    throw new Error("La nueva clave debe tener al menos 8 caracteres.");
  }
  const record = await findDashboardAuthByUsername(username);
  if (!record || !record.activo) {
    throw new Error("Usuario no encontrado.");
  }
  const matches = await bcrypt.compare(currentPassword, record.passwordHash);
  if (!matches) {
    throw new Error("La clave actual no es correcta.");
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  try {
    const pool = await getPool();
    await pool
      .request()
      .input("username", sql.NVarChar(120), record.username)
      .input("passwordHash", sql.NVarChar(200), passwordHash)
      .query(
        prefixSqlBatch(`
          UPDATE dbo.Ges_DashUsuario
          SET PasswordHash = @passwordHash, UpdatedAt = SYSUTCDATETIME()
          WHERE LOWER(Username) = LOWER(@username)
        `),
      );
  } catch (error) {
    wrapAuthError(error);
  }
}
