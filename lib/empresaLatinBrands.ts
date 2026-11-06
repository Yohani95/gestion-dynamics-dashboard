import { sql } from "@/lib/db";

export function isLatinBrandsEmpresa(descripcion: string): boolean {
  return descripcion.toUpperCase().includes("LATINBRAN");
}

export function folioExternoDynamics(tipo: string, numero: string): string {
  const n = String(numero ?? "").trim().replace(/^(39|33|61)-/i, "");
  const t = tipo.trim().toUpperCase();
  if (!n) return n;
  if (t === "NCV") return `61-${n}`;
  if (t === "FCV") return `33-${n}`;
  if (t === "BLE") return `39-${n}`;
  return n;
}

export function resolveDynamicsProcedure(
  kind: "enviar" | "registrar",
  descripcion: string,
): string {
  const latinBrands = isLatinBrandsEmpresa(descripcion);
  if (kind === "enviar") {
    return latinBrands
      ? "dbo.Ges_EnviaVenta_Dyn_optimizado_v2"
      : "dbo.Ges_EnviaVenta_Dyn_optimizado";
  }
  return latinBrands
    ? "dbo.Ges_Registra_Venta_Dyn_V2"
    : "dbo.Ges_Registra_Venta__Dyn_optimizado";
}

export async function loadLatestDynamicsSyncError(
  pool: sql.ConnectionPool,
  codEmpresa: string,
): Promise<string | null> {
  const result = await pool
    .request()
    .input("CodEmpresa", sql.UniqueIdentifier, codEmpresa)
    .query<{ Mensaje: string | null; Detalle: string | null }>(`
      SELECT TOP 1 Mensaje, CONVERT(NVARCHAR(800), Detalle) AS Detalle
      FROM dbo.Ges_Log_Sync WITH (NOLOCK)
      WHERE Cod_Empresa = @CodEmpresa
        AND Status = N'ERROR'
        AND Fecha >= DATEADD(MINUTE, -15, GETDATE())
      ORDER BY Fecha DESC, Id_Log DESC
    `);
  const row = result.recordset[0];
  if (!row) return null;
  const mensaje = String(row.Mensaje ?? "").trim();
  const detalle = String(row.Detalle ?? "");
  const bcMessage = detalle.match(/"message"\s*:\s*"([^"]+)"/)?.[1]?.trim();
  const parts = [mensaje, bcMessage].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

export async function loadLatestRegistroError(
  pool: sql.ConnectionPool,
  codEmpresa: string,
  numero: string,
): Promise<string | null> {
  const folio = String(numero ?? "").trim().replace(/^(39|33|61)-/i, "");
  const result = await pool
    .request()
    .input("CodEmpresa", sql.UniqueIdentifier, codEmpresa)
    .input("Numero", sql.NVarChar(20), folio)
    .query<{ Mensaje: string | null; Error: string | null }>(`
      SELECT TOP 1 Mensaje, Error
      FROM (
        SELECT Fecha, Mensaje, CONVERT(NVARCHAR(800), Error) AS Error
        FROM dbo.Ges_Salida_Error_Dyn WITH (NOLOCK)
        WHERE Cod_Empresa = @CodEmpresa
          AND Fecha >= DATEADD(MINUTE, -15, GETDATE())
          AND (
            CONVERT(NVARCHAR(20), Numero) = @Numero
            OR CONVERT(NVARCHAR(20), Numero) LIKE '%' + @Numero
          )
        UNION ALL
        SELECT Fecha, Mensaje, CONVERT(NVARCHAR(800), Detalle) AS Error
        FROM dbo.Ges_Log_Sync WITH (NOLOCK)
        WHERE Cod_Empresa = @CodEmpresa
          AND Status = N'ERROR'
          AND Procedimiento LIKE N'%Registra%'
          AND Fecha >= DATEADD(MINUTE, -15, GETDATE())
          AND (
            Ref_Doc LIKE N'%' + @Numero + N'%'
            OR Mensaje LIKE N'%' + @Numero + N'%'
            OR Detalle LIKE N'%' + @Numero + N'%'
          )
      ) U
      ORDER BY Fecha DESC
    `);
  const row = result.recordset[0];
  if (!row) return null;
  const mensaje = String(row.Mensaje ?? "").trim();
  const error = String(row.Error ?? "").replace(/<\/?Error>/gi, "").trim();
  const parts = [mensaje, error].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

export type LineasEnvioResumen = {
  esperadas: number;
  enviadas: number;
  minEstado: number | null;
};

/** Líneas de Gestión vs enviadas a Dynamics (estado >= 2 e Id_Documento_Dynamics). */
export async function loadLineasEnvioResumen(
  pool: sql.ConnectionPool,
  tipo: string,
  idDocumento: string,
): Promise<LineasEnvioResumen | null> {
  const t = tipo.trim().toUpperCase();
  if (!idDocumento || (t !== "BLE" && t !== "FCV" && t !== "NCV")) return null;

  const sqlPorTipo =
    t === "BLE"
      ? `
        SELECT
          COUNT(*) AS Esperadas,
          ISNULL(SUM(CASE
            WHEN E.Estado >= 2
              AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(100), E.Id_Documento_Dynamics))), '') IS NOT NULL
            THEN 1 ELSE 0 END), 0) AS Enviadas,
          MIN(E.Estado) AS MinEstado
        FROM Ges_BlvDetalle D WITH (NOLOCK)
        LEFT JOIN Ges_EstadoEnvioDynamics E WITH (NOLOCK)
          ON E.Id_Documento = D.Id_Boleta AND E.Id_Documento_Detalle = D.Id_DetalleBoleta
        WHERE D.Id_Boleta = @IdDocumento
          AND UPPER(LTRIM(RTRIM(ISNULL(D.Tipo_Movimiento, '')))) <> 'C'
      `
      : t === "FCV"
        ? `
        SELECT
          COUNT(*) AS Esperadas,
          ISNULL(SUM(CASE
            WHEN E.Estado >= 2
              AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(100), E.Id_Documento_Dynamics))), '') IS NOT NULL
            THEN 1 ELSE 0 END), 0) AS Enviadas,
          MIN(E.Estado) AS MinEstado
        FROM Ges_FcvDetalle D WITH (NOLOCK)
        LEFT JOIN Ges_EstadoEnvioDynamics E WITH (NOLOCK)
          ON E.Id_Documento = D.Id_Factura AND E.Id_Documento_Detalle = D.Id_DetalleFactura
        WHERE D.Id_Factura = @IdDocumento
      `
        : `
        SELECT
          COUNT(*) AS Esperadas,
          ISNULL(SUM(CASE
            WHEN E.Estado >= 2
              AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(100), E.Id_Documento_Dynamics))), '') IS NOT NULL
            THEN 1 ELSE 0 END), 0) AS Enviadas,
          MIN(E.Estado) AS MinEstado
        FROM Ges_NcvDetalle D WITH (NOLOCK)
        LEFT JOIN Ges_EstadoEnvioDynamics E WITH (NOLOCK)
          ON E.Id_Documento = D.Id_NotaCredito AND E.Id_Documento_Detalle = D.Id_DetalleNotaCredito
        WHERE D.Id_NotaCredito = @IdDocumento
      `;

  const result = await pool
    .request()
    .input("IdDocumento", sql.UniqueIdentifier, idDocumento)
    .query<{ Esperadas: number; Enviadas: number; MinEstado: number | null }>(sqlPorTipo);
  const row = result.recordset[0];
  if (!row) return null;
  return {
    esperadas: Number(row.Esperadas ?? 0),
    enviadas: Number(row.Enviadas ?? 0),
    minEstado: row.MinEstado == null ? null : Number(row.MinEstado),
  };
}

export async function loadMinEstadoEnvio(
  pool: sql.ConnectionPool,
  idDocumento: string,
): Promise<number | null> {
  const result = await pool
    .request()
    .input("IdDocumento", sql.UniqueIdentifier, idDocumento)
    .query<{ MinEstado: number | null }>(`
      SELECT MIN(Estado) AS MinEstado
      FROM dbo.Ges_EstadoEnvioDynamics WITH (NOLOCK)
      WHERE Id_Documento = @IdDocumento
    `);
  const value = result.recordset[0]?.MinEstado;
  return value == null ? null : Number(value);
}

export async function loadEmpresaDescripcion(
  pool: sql.ConnectionPool,
  codEmpresa: string,
): Promise<string> {
  const result = await pool
    .request()
    .input("CodEmpresa", sql.UniqueIdentifier, codEmpresa)
    .query<{ Descripcion: string | null }>(
      "SELECT TOP 1 Descripcion FROM Ges_Empresas WITH (NOLOCK) WHERE Cod_Empresa = @CodEmpresa",
    );
  return String(result.recordset[0]?.Descripcion ?? "").trim();
}
