import { NextRequest, NextResponse } from "next/server";
import { getPool, query, sql, executeProcedure } from "@/lib/db";
import { getAdminSessionFromRequest } from "@/lib/auth";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { resolveInstanceId } from "@/lib/instances";
import {
  folioExternoDynamics,
  isLatinBrandsEmpresa,
  loadEmpresaDescripcion,
  loadLatestRegistroError,
  loadLineasEnvioResumen,
  loadMinEstadoEnvio,
  resolveDynamicsProcedure,
} from "@/lib/empresaLatinBrands";

export const dynamic = "force-dynamic";

type DocInfo = { Cod_Empresa: string; Fecha_Emision: string };

export async function POST(request: NextRequest) {
  const instance = resolveInstanceId(request.headers.get("x-instance"));
  const actionName = "VENTA_REGISTRAR";

  let body: { numero?: string; tipo?: string; codEmpresa?: string; fecha?: string; documento?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "JSON invalido. Esperado: { codEmpresa, fecha [, documento] } o { numero }." },
      { status: 400 },
    );
  }

  const authTargetName = body.numero?.trim() || body.documento?.trim() || "UNKNOWN";
  const adminSession = await getAdminSessionFromRequest(request);
  if (!adminSession) {
    const auditId = await insertAdvancedAuditSafe({
      instance,
      userApp: null,
      action: actionName,
      targetType: "VENTA",
      targetName: authTargetName,
      result: "DENIED",
      detail: "Accion denegada: sesion de administrador requerida.",
    });

    return NextResponse.json(
      { ok: false, error: "Sesion de administrador requerida.", auditId },
      { status: 401 },
    );
  }

  if (adminSession.role !== "ADMIN") {
    const auditId = await insertAdvancedAuditSafe({
      instance,
      userApp: adminSession.username,
      action: actionName,
      targetType: "VENTA",
      targetName: authTargetName,
      result: "DENIED",
      detail: "Accion denegada: rol sin privilegios de administrador.",
    });

    return NextResponse.json(
      {
        ok: false,
        error: "El usuario no tiene permisos para ejecutar acciones.",
        auditId,
      },
      { status: 403 },
    );
  }

  let codEmpresa = "";
  let fecha = "";
  let documento: string | null = body.documento?.trim() || null;
  let targetName = authTargetName;
  const tipoDoc = (body.tipo ?? "").trim().toUpperCase();

  if (body.codEmpresa && body.fecha) {
    codEmpresa = body.codEmpresa;
    fecha = body.fecha;
  } else if (body.numero?.trim()) {
    const numero = body.numero.trim();
    const sqlDoc = `
      SELECT TOP 1 Cod_Empresa, CONVERT(NVARCHAR(10), Fecha_Emision, 120) AS Fecha_Emision
      FROM (
        SELECT Cab.Cod_Empresa, Cab.Fecha_Emision
        FROM Ges_BlvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Nro_Impreso = TRY_CAST(@numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @numero
        UNION ALL
        SELECT Cab.Cod_Empresa, Cab.Fecha_Emision
        FROM Ges_FcvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Nro_Impreso = TRY_CAST(@numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @numero
        UNION ALL
        SELECT Cab.Cod_Empresa, Cab.Fecha_Emision
        FROM Ges_NcvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Nro_Impreso = TRY_CAST(@numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @numero
      ) U
      ORDER BY Fecha_Emision DESC, Cod_Empresa DESC
    `;

    const rows = await query<DocInfo[]>(sqlDoc, { numero }, instance);
    const doc = rows?.[0];
    if (!doc) {
      const auditId = await insertAdvancedAuditSafe({
        instance,
        userApp: adminSession.username,
        action: actionName,
        targetType: "VENTA",
        targetName: numero,
        result: "FAILED",
        detail: "Documento no encontrado para registro.",
      });

      return NextResponse.json(
        { error: "Documento no encontrado.", numero, auditId },
        { status: 404 },
      );
    }

    codEmpresa = doc.Cod_Empresa;
    fecha = doc.Fecha_Emision;
    documento = numero;
    targetName = numero;
  } else {
    return NextResponse.json(
      { error: "Indica codEmpresa y fecha, o numero." },
      { status: 400 },
    );
  }

  try {
    const pool = await getPool(instance);
    const descripcionEmpresa = await loadEmpresaDescripcion(pool, codEmpresa);
    const procedureName = resolveDynamicsProcedure("registrar", descripcionEmpresa);
    const folio = isLatinBrandsEmpresa(descripcionEmpresa) && tipoDoc
      ? folioExternoDynamics(tipoDoc, documento || targetName)
      : (documento ?? "");
    const idDocumentoPre = await loadIdDocumento(pool, tipoDoc, documento || targetName, codEmpresa);
    const lineasEnvio = idDocumentoPre
      ? await loadLineasEnvioResumen(pool, tipoDoc, idDocumentoPre)
      : null;

    if (lineasEnvio && (lineasEnvio.esperadas <= 0 || lineasEnvio.enviadas < lineasEnvio.esperadas)) {
      const faltan = Math.max(0, lineasEnvio.esperadas - lineasEnvio.enviadas);
      const mensaje = `No se registra: ${lineasEnvio.enviadas} de ${lineasEnvio.esperadas} líneas enviadas a Dynamics. Faltan ${faltan}. Completa el envío antes de registrar.`;
      const auditId = await insertAdvancedAuditSafe({
        instance,
        userApp: adminSession.username,
        action: actionName,
        targetType: "VENTA",
        targetName,
        result: "FAILED",
        detail: mensaje,
      });
      return NextResponse.json({
        ok: false,
        error: mensaje,
        mensaje,
        procedureName,
        folio,
        estadoEnvio: lineasEnvio.minEstado,
        lineasEnviadas: lineasEnvio.enviadas,
        lineasEsperadas: lineasEnvio.esperadas,
        codEmpresa,
        fecha,
        documento: documento ?? null,
        auditId,
      }, { status: 409 });
    }

    const execResult = await executeProcedure(
      pool,
      procedureName,
      (req) => {
        req.input("Cod_Empresa", sql.UniqueIdentifier, codEmpresa);
        req.input("Fecha", sql.Date, new Date(fecha));
        req.input("Posicion", sql.Int, 1);
        req.input("Procesos", sql.Int, 1);
        req.input("Documento", sql.VarChar(20), folio);
      },
      "@Cod_Empresa = @Cod_Empresa, @Fecha = @Fecha, @Posicion = @Posicion, @Procesos = @Procesos, @Documento = @Documento",
    );

    const spError = extractRegistrarSpError(execResult);
    const idDocumento = idDocumentoPre ?? (await loadIdDocumento(pool, tipoDoc, documento || targetName, codEmpresa));
    const minEstado = idDocumento ? await loadMinEstadoEnvio(pool, idDocumento) : null;
    const salidaError = await loadLatestRegistroError(pool, codEmpresa, documento || targetName);
    const latinBrands = isLatinBrandsEmpresa(descripcionEmpresa);
    const registrado = minEstado != null && minEstado >= 3;
    const failed = Boolean(spError) || (latinBrands && !registrado);
    const mensaje = failed
      ? (spError
        || salidaError
        || `No se registro en Dynamics${minEstado == null ? "" : ` (estado ${minEstado}; se esperaba 3)`}. Folio BC ${folio}.`)
      : "Registro ejecutado.";

    const auditId = await insertAdvancedAuditSafe({
      instance,
      userApp: adminSession.username,
      action: actionName,
      targetType: "VENTA",
      targetName,
      result: failed ? "FAILED" : "SUCCESS",
      detail: failed ? mensaje : "Registro ejecutado correctamente.",
    });

    if (failed) {
      return NextResponse.json({
        ok: false,
        error: mensaje,
        mensaje,
        procedureName,
        folio,
        estadoEnvio: minEstado,
        codEmpresa,
        fecha,
        documento: documento ?? null,
        auditId,
      }, { status: 409 });
    }

    return NextResponse.json({
      ok: true,
      mensaje,
      procedureName,
      folio,
      estadoEnvio: minEstado,
      codEmpresa,
      fecha,
      documento: documento ?? null,
      auditId,
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    const auditId = await insertAdvancedAuditSafe({
      instance,
      userApp: adminSession.username,
      action: actionName,
      targetType: "VENTA",
      targetName,
      result: "FAILED",
      detail: `Error interno: ${err.message}`,
    });

    console.error("[API documento/registrar]", err.message);
    return NextResponse.json(
      { error: err.message, ok: false, auditId },
      { status: 500 },
    );
  }
}

function extractRegistrarSpError(result: { recordset?: unknown; recordsets?: unknown[] }): string | null {
  const sets = result.recordsets ?? (result.recordset ? [result.recordset] : []);
  for (const set of sets) {
    if (!Array.isArray(set)) continue;
    for (const row of set) {
      if (!row || typeof row !== "object") continue;
      const vals = Object.values(row as Record<string, unknown>).map((value) => String(value ?? "").trim());
      const hit = vals.find((value) =>
        /^Error\s*\d/i.test(value)
        || /^ERROR\b/i.test(value)
        || /NO Cuadrada/i.test(value)
        || /No hay documentos pendientes/i.test(value)
        || /Sin match Gestion/i.test(value)
        || /No pudo ser Registrado/i.test(value)
      );
      if (hit) return vals.filter(Boolean).join(" ");
    }
  }
  return null;
}

async function loadIdDocumento(
  pool: Awaited<ReturnType<typeof getPool>>,
  tipo: string,
  numero: string,
  codEmpresa: string,
): Promise<string | null> {
  const folio = String(numero ?? "").trim().replace(/^(39|33|61)-/i, "");
  if (!folio || !codEmpresa) return null;
  const result = await pool
    .request()
    .input("Numero", sql.NVarChar(20), folio)
    .input("CodEmpresa", sql.UniqueIdentifier, codEmpresa)
    .input("Tipo", sql.NVarChar(10), tipo)
    .query<{ Id_Documento: string }>(`
      SELECT TOP 1 Id_Documento
      FROM (
        SELECT 'BLE' AS Tipo, Cab.Id_Boleta AS Id_Documento, Cab.Fecha_Emision
        FROM Ges_BlvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Cod_Empresa = @CodEmpresa
          AND (Cab.Nro_Impreso = TRY_CAST(@Numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @Numero)
        UNION ALL
        SELECT 'FCV', Cab.Id_Factura, Cab.Fecha_Emision
        FROM Ges_FcvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Cod_Empresa = @CodEmpresa
          AND (Cab.Nro_Impreso = TRY_CAST(@Numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @Numero)
        UNION ALL
        SELECT 'NCV', Cab.Id_NotaCredito, Cab.Fecha_Emision
        FROM Ges_NcvCabecera Cab WITH (NOLOCK)
        WHERE Cab.Cod_Empresa = @CodEmpresa
          AND (Cab.Nro_Impreso = TRY_CAST(@Numero AS INT) OR CONVERT(NVARCHAR(20), Cab.Nro_Impreso) = @Numero)
      ) U
      WHERE (@Tipo = '' OR Tipo = @Tipo)
      ORDER BY Fecha_Emision DESC
    `);
  return result.recordset[0]?.Id_Documento ?? null;
}
