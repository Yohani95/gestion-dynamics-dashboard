import "server-only";
import sql from "mssql";
import { getPool, prefixSqlBatch } from "@/lib/db";
import { getHermesPool } from "./database";
import { buildDeliveryGuides, buildEitTrace, chileWallToIso, traceDeadline, traceIso, traceNumber, traceText } from "./traceModel";
import type { HermesBannerConfig } from "./types";

export async function findGestionTrace(config: HermesBannerConfig, orderId: string) {
  const pool = await traceDeadline(getPool(config.instance));
  const company = config.bannerCode === "THELINE" ? "International" : config.bannerCode === "HIT" ? "HIT SA" : "%SALTY%";
  const request = pool.request().input("OrderId", sql.NVarChar(100), orderId).input("Company", sql.NVarChar(120), company);
  const timer = setTimeout(() => request.cancel(), 15_000);
  const result = await request.query(prefixSqlBatch(`
    SELECT TOP(2) O.id, O.Cod_Pedido, O.Id_Pedido_Origen, O.Id_Pedido_Externo, O.Id_Pedido_VTEX, O.buy_order,
      O.NroTicket, O.Id_Delivery, B.Nro_Impreso, TD.Descripcion AS DestinationStore, P.Descripcion AS ShippingState,
      CONVERT(varchar(23), B.Fecha_Registro, 126) AS InvoiceAt,
      CONVERT(varchar(23), I.Fecha, 126) AS EitAt
    FROM dbo.Ges_EcoOrders O
    JOIN dbo.Ges_Tiendas T ON T.Cod_Tienda=O.Cod_TiendaPreparacion
    JOIN dbo.Ges_Empresas E ON E.Cod_Empresa=T.Cod_Empresa
    LEFT JOIN dbo.Ges_Tiendas TD ON TD.Cod_Tienda=O.Cod_TiendaDestino
    LEFT JOIN dbo.Ges_BlvCabecera B ON B.Id_Boleta=O.Id_Boleta
    LEFT JOIN dbo.Ges_Parametros P ON P.Cod_Parametro=TRY_CONVERT(uniqueidentifier,O.shipping_status) AND P.Tipo='ET'
    OUTER APPLY (SELECT MIN(Fecha) AS Fecha FROM dbo.Ges_IntegracionEIT WHERE NroTicket=O.NroTicket AND TipoInterfaz=2 AND Estado='Enviado') I
    WHERE E.Descripcion LIKE @Company AND (O.id=TRY_CONVERT(int,@OrderId) OR O.Id_Pedido_Origen=@OrderId OR O.Id_Pedido_Externo=@OrderId OR O.Id_Pedido_VTEX=@OrderId OR O.buy_order=@OrderId)
    ORDER BY O.FechaHoraCarga DESC;
  `)).finally(() => clearTimeout(timer));
  if (result.recordset.length > 1) throw new Error("El identificador corresponde a varios pedidos de Gestión; utiliza el ID ERP específico.");
  const row = result.recordset[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const detail = await traceDeadline(pool.request().input("Pedido", sql.UniqueIdentifier, row.Cod_Pedido).query(prefixSqlBatch(`
    SELECT P.EstiloColorTalla, P.CodigoBarra, P.Cantidad, P.Id_Delivery, P.Id_Courier, T.Descripcion AS PreparationStore
    FROM dbo.Ges_EcoOrder_Product P LEFT JOIN dbo.Ges_Tiendas T ON T.Cod_Tienda=P.Cod_TiendaPreparacion
    WHERE P.Cod_Pedido=@Pedido ORDER BY P.NroLinea;
  `)));
  return {
    erpId: traceText(row.id),
    moddoId: traceText(row.Id_Pedido_Externo) || traceText(row.buy_order),
    vtexId: traceText(row.Id_Pedido_VTEX) || traceText(row.Id_Pedido_Origen),
    invoice: { number: traceText(row.Nro_Impreso), registeredAt: chileWallToIso(row.InvoiceAt) },
    eit: buildEitTrace({ ticket: row.NroTicket, sentAt: chileWallToIso(row.EitAt), state: row.ShippingState,
      store: [...new Set((detail.recordset as Record<string, unknown>[]).map(x => traceText(x.PreparationStore)).filter(Boolean))].join(", ") }),
    delivery: { guides: buildDeliveryGuides(row.Id_Delivery, detail.recordset as Record<string, unknown>[]), destinationStore: traceText(row.DestinationStore) },
    lines: (detail.recordset as Record<string, unknown>[]).map(x => ({ sku: traceText(x.EstiloColorTalla) || "", ean: traceText(x.CodigoBarra), quantity: traceNumber(x.Cantidad) ?? 0, preparationStore: traceText(x.PreparationStore) })),
  };
}

export type TraceDispatchTarget = { ean: string; warehouse: string };
export async function findTraceDispatches(banner: string, at: string, targets: TraceDispatchTarget[]) {
  if (!targets.length) return [];
  const pool = await traceDeadline(getHermesPool());
  const request = pool.request().input("Banner", sql.NVarChar(32), banner).input("At", sql.DateTimeOffset, new Date(at));
  const values = targets.map((target, index) => {
    request.input(`ean${index}`, sql.NVarChar(100), target.ean).input(`wh${index}`, sql.NVarChar(100), target.warehouse);
    return `(@ean${index},@wh${index})`;
  }).join(",");
  const timeout = setTimeout(() => request.cancel(), 30_000);
  const result = await request.query(`
    DECLARE @Targets TABLE(Ean nvarchar(100),Warehouse nvarchar(100)); INSERT INTO @Targets VALUES ${values};
    DECLARE @Queue TABLE(Id uniqueidentifier PRIMARY KEY);
    INSERT INTO @Queue SELECT Id FROM dbo.integration_queue_items
      WHERE BannerCode=@Banner AND IntegrationType='Stock' AND EnqueuedAtUtc<=@At
      AND JSON_VALUE(EntityKeysJson,'$.warehouse') IN (SELECT Warehouse FROM @Targets);
    DECLARE @Payloads TABLE(CreatedAtUtc datetimeoffset,StatusCode int,Content nvarchar(max));
    INSERT INTO @Payloads SELECT p.CreatedAtUtc,p.StatusCode,p.RequestContent
      FROM dbo.integration_payloads p JOIN @Queue q ON q.Id=p.QueueItemId
      WHERE p.CreatedAtUtc<=@At AND p.StatusCode BETWEEN 200 AND 299;
    WITH Matches AS (
      SELECT T.Ean,T.Warehouse,J.stock,P.CreatedAtUtc,P.StatusCode,
        ROW_NUMBER() OVER(PARTITION BY T.Ean,T.Warehouse ORDER BY P.CreatedAtUtc DESC) AS rn
      FROM @Payloads P CROSS APPLY OPENJSON(P.Content,'$.suministros')
        WITH(ean nvarchar(100) '$.ean', idTienda nvarchar(100) '$.idTienda', stock int '$.stock') J
      JOIN @Targets T ON T.Ean=J.ean AND T.Warehouse=J.idTienda
    ) SELECT Ean,Warehouse,stock,CreatedAtUtc,StatusCode FROM Matches WHERE rn=1;
  `).finally(() => clearTimeout(timeout));
  return (result.recordset as Record<string, unknown>[]).flatMap(row => {
    const stock = traceNumber(row.stock), date = traceIso(row.CreatedAtUtc);
    return stock !== null && date ? [{ ean: String(row.Ean), warehouse: String(row.Warehouse), stock, at: date, httpStatus: Number(row.StatusCode) }] : [];
  });
}
