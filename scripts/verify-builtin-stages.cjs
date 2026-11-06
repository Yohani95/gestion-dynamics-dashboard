const fs = require("fs");
const sql = require("mssql");

function loadEnv(filePath) {
  const env = {};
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

function parseServer(raw, portEnv) {
  if (raw.includes(",")) {
    const [host, port] = raw.split(",");
    return { server: host.trim(), port: Number(port) || 1433 };
  }
  return { server: raw, port: Number(portEnv || 1433) };
}

async function main() {
  const env = loadEnv(".env.local");
  const orderId = process.argv[2] || "1656801060222-01";
  const parsed = parseServer(env.SQL_SERVER, env.SQL_PORT);
  const pool = await new sql.ConnectionPool({
    server: parsed.server,
    port: parsed.port,
    database: env.SQL_DATABASE,
    user: env.SQL_USER,
    password: env.SQL_PASSWORD,
    options: { encrypt: env.SQL_ENCRYPT === "true", trustServerCertificate: true },
    connectionTimeout: 20000,
    requestTimeout: 60000,
  }).connect();

  const header = (
    await pool.request().input("OrderId", sql.NVarChar(100), orderId).query(`
      SELECT TOP (1)
        O.Cod_Pedido, O.Id_Pedido_Origen, O.buy_order, O.grand_total, O.status,
        O.Id_Boleta, O.Id_Delivery, O.FechaEntregaEIT, O.Cod_TiendaPreparacion,
        T.Codigo_Numerico AS TiendaCodigoNumerico, T.Descripcion AS TiendaDescripcion
      FROM dbo.Ges_EcoOrders O WITH (NOLOCK)
      LEFT JOIN dbo.Ges_Tiendas T WITH (NOLOCK) ON T.Cod_Tienda = O.Cod_TiendaPreparacion
      WHERE CONVERT(NVARCHAR(100), O.Id_Pedido_Origen) = @OrderId
         OR CONVERT(NVARCHAR(100), O.buy_order) = @OrderId
         OR CONVERT(NVARCHAR(100), O.Id_Pedido_Externo) = @OrderId
      ORDER BY COALESCE(O.FechaHoraCarga, O.created_at) DESC;
    `)
  ).recordset[0];

  let dynamics = null;
  if (header?.Id_Boleta) {
    dynamics = (
      await pool.request().input("IdDoc", sql.UniqueIdentifier, header.Id_Boleta).query(`
        SELECT TOP (1) Estado, Mensaje, Id_Documento_Dynamics, Fecha
        FROM dbo.Ges_EstadoEnvioDynamics WITH (NOLOCK)
        WHERE Id_Documento = @IdDoc
        ORDER BY Fecha DESC;
      `)
    ).recordset[0];
  }

  const lines = header?.Cod_Pedido
    ? (
        await pool.request().input("CodPedido", sql.UniqueIdentifier, header.Cod_Pedido).query(`
          SELECT EstiloColorTalla AS sku, CodigoBarra AS ean, Cantidad AS quantity
          FROM dbo.Ges_EcoOrder_Product WITH (NOLOCK) WHERE Cod_Pedido = @CodPedido;
        `)
      ).recordset
    : [];

  await pool.close();

  const fulfillment =
    header?.FechaEntregaEIT || header?.Id_Delivery
      ? { type: "eit", code: header.Id_Delivery || String(header.TiendaCodigoNumerico) }
      : header?.Cod_TiendaPreparacion
        ? { type: "store", code: String(header.TiendaCodigoNumerico) }
        : { type: "unknown", code: null };

  console.log(
    JSON.stringify(
      {
        envSources: {
          sat: env.HERMES_SAT_ORDER_VIEW,
          dynamics: env.HERMES_DYNAMICS_ORDER_VIEW,
          fulfillment: env.HERMES_FULFILLMENT_ORDER_VIEW,
        },
        stages: {
          sat: header ? "present" : "missing",
          dynamics: dynamics ? "present" : "missing",
          fulfillment: fulfillment.type === "unknown" ? "missing" : "present",
        },
        header,
        dynamics,
        fulfillment,
        lineCount: lines.length,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }, null, 2));
  process.exit(1);
});
