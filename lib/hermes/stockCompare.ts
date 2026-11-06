import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import type { InstanceId } from "@/lib/instances";

export type StockRow = {
  ean: string;
  sku: string;
  store: string;
  /** Entidad Gestion de origen (default=TheLine/TL Group, andpac, tecnobuy). */
  entity: InstanceId;
  entityLabel: string;
  satStock: number;
  dynStock: number;
  diff: number;
  enSat: boolean;
  enDynamics: boolean;
  asOf: string | null;
};

const entityLabels: Record<InstanceId, string> = {
  default: "The Line",
  andpac: "AndPac",
  tecnobuy: "TecnoBuy",
  dwhdev2: "DWH",
};

/** Instancia principal del banner (compat). */
export function resolveStockInstance(bannerCode: string): InstanceId {
  return resolveStockInstances(bannerCode)[0] ?? "default";
}

/**
 * Entidades Gestion a consultar.
 * Nike/SKU compartidos: The Line (default) + AndPac para banners del grupo Salty/AndPac/Comercializadora
 * y también al revés cuando el banner es The Line / HIT.
 */
export function resolveStockInstances(bannerCode: string): InstanceId[] {
  const code = bannerCode.trim().toUpperCase();
  if (code === "TECNOBUY") return ["tecnobuy"];
  if (code === "SALTY" || code === "ANDPAC" || code === "COMERCIALIZADORA") {
    return ["andpac", "default"];
  }
  // THELINE, HIT y resto
  return ["default", "andpac"];
}

function chunk<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function uniqueCodes(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function compareOnInstance(
  instance: InstanceId,
  uniqueEans: string[],
  uniqueSkus: string[],
): Promise<StockRow[]> {
  const pool = await getPool(instance);
  const rows: StockRow[] = [];
  const seen = new Set<string>();
  const eanBatches = uniqueEans.length ? chunk(uniqueEans, 40) : [[] as string[]];

  for (let batchIndex = 0; batchIndex < eanBatches.length; batchIndex += 1) {
    const eanBatch = eanBatches[batchIndex];
    const skuBatch = batchIndex === 0 ? uniqueSkus : [];
    if (!eanBatch.length && !skuBatch.length) continue;

    const request = pool.request();
    const whereParts: string[] = [];

    if (eanBatch.length) {
      const placeholders = eanBatch.map((ean, index) => {
        const name = `ean${index}`;
        request.input(name, sql.NVarChar(64), ean);
        return `@${name}`;
      });
      whereParts.push(`CONVERT(NVARCHAR(64), P.Codigo_Barra) IN (${placeholders.join(", ")})`);
    }

    if (skuBatch.length) {
      const placeholders = skuBatch.map((sku, index) => {
        const name = `sku${index}`;
        request.input(name, sql.NVarChar(128), sku);
        return `@${name}`;
      });
      whereParts.push(`P.EstiloColorTalla IN (${placeholders.join(", ")})`);
    }

    const result = await request.query(
      prefixSqlBatch(`
        WITH Ranked AS (
          SELECT
            CONVERT(NVARCHAR(64), P.Codigo_Barra) AS Ean,
            P.EstiloColorTalla AS Sku,
            S.Tienda,
            S.SAT_Principal,
            S.DYN_Principal,
            S.EnSat,
            S.EnDynamics,
            S.Fecha,
            ROW_NUMBER() OVER (
              PARTITION BY CONVERT(NVARCHAR(64), P.Codigo_Barra), S.Cod_Tienda
              ORDER BY S.Fecha DESC
            ) AS rn
          FROM dbo.Ges_Prd_Productos P WITH (NOLOCK)
          INNER JOIN dbo.Ges_Prd_Stock_Dynamics S WITH (NOLOCK)
            ON S.Cod_Producto = P.Cod_Producto
          WHERE ${whereParts.join(" OR ")}
        )
        SELECT Ean, Sku, Tienda, SAT_Principal, DYN_Principal, EnSat, EnDynamics, Fecha
        FROM Ranked
        WHERE rn = 1
        ORDER BY Tienda, Sku, Ean;
      `),
    );

    for (const row of result.recordset as Array<Record<string, unknown>>) {
      const ean = String(row.Ean ?? "");
      const sku = String(row.Sku ?? "");
      const store = String(row.Tienda ?? "");
      const key = `${ean}|${sku}|${store}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sat = Number(row.SAT_Principal ?? 0);
      const dyn = Number(row.DYN_Principal ?? 0);
      rows.push({
        ean,
        sku,
        store,
        entity: instance,
        entityLabel: entityLabels[instance] ?? instance,
        satStock: sat,
        dynStock: dyn,
        diff: sat - dyn,
        enSat: Boolean(row.EnSat),
        enDynamics: Boolean(row.EnDynamics),
        asOf: row.Fecha instanceof Date ? row.Fecha.toISOString() : row.Fecha ? String(row.Fecha) : null,
      });
    }
  }

  return rows;
}

/** Stock SAT vs Dynamics por EAN/SKU en las entidades Gestion relevantes (comparten SKU Nike). */
export async function compareStockByEans(
  eans: string[],
  bannerCode: string,
  skus: string[] = [],
): Promise<StockRow[]> {
  const uniqueEans = uniqueCodes(eans);
  const uniqueSkus = uniqueCodes(skus);
  if (!uniqueEans.length && !uniqueSkus.length) return [];

  const instances = resolveStockInstances(bannerCode);
  const settled = await Promise.allSettled(
    instances.map((instance) => compareOnInstance(instance, uniqueEans, uniqueSkus)),
  );

  const rows: StockRow[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") rows.push(...result.value);
  }

  return rows.sort(
    (a, b) =>
      a.entityLabel.localeCompare(b.entityLabel) ||
      a.store.localeCompare(b.store) ||
      a.sku.localeCompare(b.sku),
  );
}
