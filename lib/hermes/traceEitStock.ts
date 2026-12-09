import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { traceDeadline, traceIso, traceNumber, traceText } from "./traceModel";
import type { EitStockCapture } from "./traceTypes";

// EIT owners are independent of the order's preparation/destination store.
const OWNERS: Record<string, string> = { THELINE: "LIN", HIT: "HIT", ANDPAC: "STY" };

export async function findEitStockCaptures(banner: string, referenceAt: string, skus: string[]): Promise<Map<string, EitStockCapture>> {
  const owner = OWNERS[banner], distinct = [...new Set(skus)].filter(Boolean);
  if (!owner || !distinct.length) return new Map();
  const pool = await traceDeadline(getPool("default"));
  const request = pool.request().input("Owner", sql.VarChar(50), owner).input("At", sql.DateTime2, new Date(referenceAt));
  const parameters = distinct.map((sku, index) => { request.input(`sku${index}`, sql.VarChar(50), sku); return `@sku${index}`; }).join(",");
  const timeout = setTimeout(() => request.cancel(), 15_000);
  // fecha_actualizacion is the source cut. fecha_respaldo is the following day's archive time.
  // A later archive of an earlier cut is valid; a cut after the purchase is never used.
  const result = await request.query(prefixSqlBatch(`
    WITH Captures AS (
      SELECT item_code,own_code,whs_code,stock_disponible,fecha_actualizacion,fecha_respaldo
      FROM Gestion2.dbo.respaldo_productos_eit
      WHERE own_code=@Owner AND whs_code='CD01' AND item_code IN (${parameters})
        AND fecha_actualizacion<=@At AND fecha_actualizacion>=DATEADD(day,-30,@At)
      UNION ALL
      SELECT item_code,own_code,whs_code,stock_disponible,fecha_actualizacion,CAST(NULL AS datetime2)
      FROM Gestion2.dbo.Producto
      WHERE own_code=@Owner AND whs_code='CD01' AND item_code IN (${parameters})
        AND fecha_actualizacion<=@At AND fecha_actualizacion>=DATEADD(day,-30,@At)
    ), Ranked AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY item_code ORDER BY fecha_actualizacion DESC,fecha_respaldo ASC) rn FROM Captures
    ) SELECT item_code,own_code,whs_code,stock_disponible,fecha_actualizacion,fecha_respaldo FROM Ranked WHERE rn=1;
  `)).finally(() => clearTimeout(timeout));
  const captures = new Map<string, EitStockCapture>();
  for (const row of result.recordset as Record<string, unknown>[]) {
    const stock = traceNumber(row.stock_disponible), at = traceIso(row.fecha_actualizacion), sku = traceText(row.item_code);
    if (stock !== null && at && sku) captures.set(sku, { stock, at, backedUpAt: traceIso(row.fecha_respaldo), warehouse: "ENEA (CD01)", owner });
  }
  return captures;
}
