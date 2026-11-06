import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import type { HermesBannerConfig } from "./types";

export type GestionProductLog = {
  createdAt: string | null;
  status: string;
  productCode: string | null;
  detail: string;
};

export type GestionProductDiagnosis = {
  logs: GestionProductLog[];
  mappedSizes: string[];
  eanAssignments: Array<{ ean: string; sku: string }>;
  sizeMappingsAvailable: boolean;
  warnings: string[];
};

async function queryWithTimeout(
  request: sql.Request,
  queryText: string,
  timeoutMs = 20_000,
) {
  const timer = setTimeout(() => request.cancel(), timeoutMs);
  try {
    return await request.query<Record<string, unknown>>(queryText);
  } finally {
    clearTimeout(timer);
  }
}

export async function getGestionProductDiagnosis(
  config: HermesBannerConfig,
  keys: string[],
  sizes: string[],
  eans: string[],
): Promise<GestionProductDiagnosis> {
  const normalizedKeys = [...new Set(keys.map((value) => value.trim()).filter(Boolean))].slice(0, 30);
  const normalizedSizes = [...new Set(sizes.map((value) => value.trim()).filter(Boolean))].slice(0, 30);
  const normalizedEans = [...new Set(eans.map((value) => value.trim()).filter(Boolean))].slice(0, 30);
  const pool = await getPool(config.instance);
  const loadLogs = async (): Promise<GestionProductLog[]> => {
    if (!normalizedKeys.length) return [];
    const request = pool.request();
    const names = normalizedKeys.map((value, index) => {
      const name = `Key${index}`;
      request.input(name, sql.NVarChar(128), value.toUpperCase());
      return `@${name}`;
    });
    const result = await queryWithTimeout(
      request,
      prefixSqlBatch(`
        SELECT TOP (100)
          L.Fecha_Carga,
          L.Resultado,
          L.EstiloColor,
          CONVERT(NVARCHAR(MAX), L.Atributos) AS Detalle
        FROM dbo.Ges_LogCargaDynamics L WITH (NOLOCK)
        WHERE L.Tipo_Carga = N'Productos'
          AND L.Fecha_Carga >= DATEADD(day, -180, GETDATE())
          AND UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(256), L.EstiloColor)))) IN (${names.join(", ")})
        ORDER BY L.Fecha_Carga DESC;
      `),
    );
    return (result.recordset as Array<Record<string, unknown>>).map((row) => ({
        createdAt: row.Fecha_Carga != null ? String(row.Fecha_Carga) : null,
        status: String(row.Resultado ?? ""),
        productCode: row.EstiloColor != null ? String(row.EstiloColor) : null,
        detail: String(row.Detalle ?? ""),
      }));
  };

  const loadSizes = async (): Promise<string[]> => {
    if (!normalizedSizes.length) return [];
    const request = pool.request();
    const names = normalizedSizes.map((value, index) => {
      const name = `Size${index}`;
      request.input(name, sql.NVarChar(128), value);
      return `@${name}`;
    });
    const result = await queryWithTimeout(
      request,
      prefixSqlBatch(`
        SELECT DISTINCT LTRIM(RTRIM(Descripcion)) AS Descripcion
        FROM dbo.Ges_Parametros WITH (NOLOCK)
        WHERE Tipo = N'L'
          AND LTRIM(RTRIM(Descripcion)) IN (${names.join(", ")});
      `),
    );
    return (result.recordset as Array<Record<string, unknown>>)
      .map((row) => String(row.Descripcion ?? "").trim())
      .filter(Boolean);
  };

  const loadEanAssignments = async (): Promise<Array<{ ean: string; sku: string }>> => {
    if (!normalizedEans.length) return [];
    const request = pool.request();
    const names = normalizedEans.map((value, index) => {
      const name = `Ean${index}`;
      request.input(name, sql.NVarChar(64), value);
      return `@${name}`;
    });
    const result = await queryWithTimeout(
      request,
      prefixSqlBatch(`
        SELECT
          LTRIM(RTRIM(Codigo_Barra)) AS Ean,
          LTRIM(RTRIM(EstiloColorTalla)) AS Sku
        FROM dbo.Ges_Prd_Productos WITH (NOLOCK)
        WHERE LTRIM(RTRIM(Codigo_Barra)) IN (${names.join(", ")});
      `),
    );
    return (result.recordset as Array<Record<string, unknown>>)
      .map((row) => ({
        ean: String(row.Ean ?? "").trim(),
        sku: String(row.Sku ?? "").trim(),
      }))
      .filter((row) => row.ean && row.sku);
  };

  const [logsResult, sizesResult, eanResult] = await Promise.allSettled([
    loadLogs(),
    loadSizes(),
    loadEanAssignments(),
  ]);
  const warnings = [logsResult, sizesResult, eanResult]
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) =>
      result.reason instanceof Error ? result.reason.message : "Consulta Gestion no disponible.",
    );

  return {
    logs: logsResult.status === "fulfilled" ? logsResult.value : [],
    mappedSizes: sizesResult.status === "fulfilled" ? sizesResult.value : [],
    eanAssignments: eanResult.status === "fulfilled" ? eanResult.value : [],
    sizeMappingsAvailable: sizesResult.status === "fulfilled",
    warnings,
  };
}
