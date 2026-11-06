const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const sql = require("mssql");

const DEFAULT_PASSWORD = "ClaveAdmin1!";

const DEFAULT_USERS = [
  { username: "Yohani95", role: "ADMIN" },
  { username: "marcia2026", role: "ADMIN" },
  { username: "raul2026", role: "ADMIN" },
  { username: "ignacio", role: "HERMES" },
];

function loadEnv(filePath) {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function parseServerHostAndPort(serverRaw, portEnv) {
  const trimmed = String(serverRaw || "").trim();
  const comma = trimmed.lastIndexOf(",");
  if (comma !== -1) {
    const host = trimmed.slice(0, comma).trim();
    const portFromHost = parseInt(trimmed.slice(comma + 1).trim(), 10);
    if (host && !Number.isNaN(portFromHost)) {
      return { server: host, port: portFromHost };
    }
  }
  const fallback = portEnv ? parseInt(portEnv, 10) : 1433;
  return {
    server: trimmed,
    port: Number.isNaN(fallback) ? 1433 : fallback,
  };
}

async function runSqlFile(pool, filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const batches = raw
    .split(/^\s*GO\s*$/gim)
    .map((batch) => batch.trim())
    .filter(Boolean);
  for (const batch of batches) {
    await pool.request().batch(batch);
  }
}

async function upsertUser(pool, username, passwordHash, roleCodigo) {
  const existing = await pool
    .request()
    .input("username", sql.NVarChar(120), username)
    .query(`
      SELECT Id
      FROM dbo.Ges_DashUsuario
      WHERE LOWER(Username) = LOWER(@username)
    `);

  let userId;
  if (existing.recordset[0]) {
    userId = existing.recordset[0].Id;
    await pool
      .request()
      .input("id", sql.Int, userId)
      .input("passwordHash", sql.NVarChar(200), passwordHash)
      .query(`
        UPDATE dbo.Ges_DashUsuario
        SET PasswordHash = @passwordHash,
            Activo = 1,
            UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @id
      `);
  } else {
    const inserted = await pool
      .request()
      .input("username", sql.NVarChar(120), username)
      .input("passwordHash", sql.NVarChar(200), passwordHash)
      .query(`
        INSERT INTO dbo.Ges_DashUsuario (Username, PasswordHash, Activo)
        OUTPUT INSERTED.Id
        VALUES (@username, @passwordHash, 1)
      `);
    userId = inserted.recordset[0].Id;
  }

  const role = await pool
    .request()
    .input("codigo", sql.NVarChar(40), roleCodigo)
    .query(`
      SELECT Id
      FROM dbo.Ges_DashRol
      WHERE Codigo = @codigo
    `);
  const roleId = role.recordset[0]?.Id;
  if (!roleId) {
    throw new Error(`Rol ${roleCodigo} no existe. Ejecuta scripts/sql/Ges_DashAuth.sql`);
  }

  await pool.request().input("usuarioId", sql.Int, userId).query(`
    DELETE FROM dbo.Ges_DashUsuarioRol WHERE UsuarioId = @usuarioId
  `);

  await pool
    .request()
    .input("usuarioId", sql.Int, userId)
    .input("rolId", sql.Int, roleId)
    .query(`
      INSERT INTO dbo.Ges_DashUsuarioRol (UsuarioId, RolId)
      VALUES (@usuarioId, @rolId)
    `);

  return userId;
}

async function main() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const env = { ...process.env, ...loadEnv(envPath) };
  const password = env.DASH_SEED_PASSWORD?.trim() || DEFAULT_PASSWORD;
  const users = DEFAULT_USERS.map((user) => ({ ...user, password }));

  const { server, port } = parseServerHostAndPort(env.SQL_SERVER, env.SQL_PORT);
  if (!server || !env.SQL_DATABASE) {
    throw new Error("Faltan SQL_SERVER o SQL_DATABASE en .env.local");
  }

  const pool = await new sql.ConnectionPool({
    server,
    database: env.SQL_DATABASE,
    user: env.SQL_USER,
    password: env.SQL_PASSWORD,
    port,
    options: {
      encrypt: env.SQL_ENCRYPT === "true",
      trustServerCertificate: true,
    },
    connectionTimeout: 30000,
    requestTimeout: 30000,
  }).connect();

  try {
    const schemaPath = path.resolve(process.cwd(), "scripts/sql/Ges_DashAuth.sql");
    await runSqlFile(pool, schemaPath);

    for (const user of users) {
      const passwordHash = bcrypt.hashSync(user.password, 12);
      await upsertUser(pool, user.username, passwordHash, user.role);
      console.log(`OK ${user.username} (${user.role})`);
    }
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
