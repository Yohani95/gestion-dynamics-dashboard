import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest, hasPermission, PERMISSION } from "@/lib/auth";
import { insertAdvancedAuditSafe } from "@/lib/advancedControl";
import { getBannerConfig } from "@/lib/hermes/config";
import {
  findHermesOrderById,
  findHermesOrderRecord,
  updateHermesOrderStatus,
} from "@/lib/hermes/database";
import {
  getDynamicsOrder,
  getFulfillmentOrder,
  getHermesOrder,
  getSatOrder,
  getVtexOrder,
} from "@/lib/hermes/providers";
import { probeModdoStatus, reconcileOrderById } from "@/lib/hermes/reconciliation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const banner = request.nextUrl.searchParams.get("banner") || "THELINE";
  const hermesOnly = request.nextUrl.searchParams.get("hermesOnly") === "1";
  const reconcile = request.nextUrl.searchParams.get("reconcile") === "1";
  const moddoOnly = request.nextUrl.searchParams.get("moddoOnly") === "1";
  const config = getBannerConfig(banner);

  if (moddoOnly) {
    if (!config) return NextResponse.json({ error: "Banner inválido." }, { status: 400 });
    try {
      const status = await probeModdoStatus(banner, orderId);
      return NextResponse.json(
        { banner, orderId, moddo: { status } },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "MODDO no disponible." },
        { status: 502 },
      );
    }
  }

  if (hermesOnly) {
    try {
      const record =
        (await findHermesOrderRecord(orderId, config?.idSite ?? null)) ??
        (await findHermesOrderRecord(orderId, null));
      if (!record) {
        return NextResponse.json(
          { error: "Pedido no encontrado en HermesDb.moddo_orders." },
          { status: 404 },
        );
      }
      return NextResponse.json({ banner, orderId, hermesDb: record }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "HERMES no disponible." },
        { status: 502 },
      );
    }
  }

  if (reconcile) {
    if (!config) return NextResponse.json({ error: "Banner inválido." }, { status: 400 });
    try {
      const result = await reconcileOrderById(banner, orderId);
      return NextResponse.json(
        { banner, orderId, ...result },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "No fue posible conciliar el pedido." },
        { status: 404 },
      );
    }
  }

  if (!config) return NextResponse.json({ error: "Banner inválido." }, { status: 400 });
  const results = await Promise.allSettled([
    getVtexOrder(config, orderId),
    getHermesOrder(config, orderId),
    getSatOrder(config, orderId),
    getDynamicsOrder(config, orderId),
    getFulfillmentOrder(config, orderId),
  ]);
  const names = ["vtex", "hermes", "sat", "dynamics", "fulfillment"] as const;
  const sources = Object.fromEntries(
    results.map((result, index) => [
      names[index],
      result.status === "fulfilled"
        ? { status: result.value ? "present" : "missing", order: result.value }
        : {
            status: "unavailable",
            error: result.reason instanceof Error ? result.reason.message : "Fuente no disponible.",
          },
    ]),
  ) as Record<string, unknown>;
  return NextResponse.json({ banner, orderId, sources }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const session = await getAdminSessionFromRequest(request);
  const { orderId } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    banner?: string;
    status?: number;
    externalStatusId?: number | null;
    id?: string;
  };
  const banner = body.banner || request.nextUrl.searchParams.get("banner") || "THELINE";
  const config = getBannerConfig(banner);

  if (!session || !hasPermission(session, PERMISSION.HERMES_OPERATE)) {
    await insertAdvancedAuditSafe({
      instance: config?.instance ?? "default",
      userApp: session?.username,
      action: "UPDATE",
      targetType: "HERMES",
      targetName: orderId,
      result: "DENIED",
      detail: "Se requiere permiso hermes.operate para cambiar Status en moddo_orders.",
    });
    return NextResponse.json({ error: "No tienes permiso para cambiar Status en HermesDb." }, { status: 403 });
  }

  if (typeof body.status !== "number" || !Number.isInteger(body.status) || body.status < 0 || body.status > 99) {
    return NextResponse.json({ error: "status debe ser un entero entre 0 y 99." }, { status: 400 });
  }

  try {
    const target = body.id
      ? await findHermesOrderById(body.id)
      : ((await findHermesOrderRecord(orderId, config?.idSite ?? null)) ??
        (await findHermesOrderRecord(orderId, null)));

    if (!target) {
      return NextResponse.json({ error: "Pedido no encontrado en HermesDb." }, { status: 404 });
    }

    const before = { status: target.status, externalStatusId: target.externalStatusId };
    const updated = await updateHermesOrderStatus({
      id: target.id,
      status: body.status,
      externalStatusId: body.externalStatusId,
    });

    await insertAdvancedAuditSafe({
      instance: config?.instance ?? "default",
      userApp: session.username,
      action: "UPDATE",
      targetType: "HERMES",
      targetName: target.orderNumber || orderId,
      result: "SUCCESS",
      detail:
        `moddo_orders Id=${target.id} Status ${before.status}->${body.status}` +
        (body.externalStatusId !== undefined
          ? ` ExternalStatusId ${before.externalStatusId}->${body.externalStatusId}`
          : ""),
    });

    return NextResponse.json(
      { banner, orderId, before, hermesDb: updated },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible actualizar.";
    await insertAdvancedAuditSafe({
      instance: config?.instance ?? "default",
      userApp: session.username,
      action: "UPDATE",
      targetType: "HERMES",
      targetName: orderId,
      result: "FAILED",
      detail: message,
    });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
