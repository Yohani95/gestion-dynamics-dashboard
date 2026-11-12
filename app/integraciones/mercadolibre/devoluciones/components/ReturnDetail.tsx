"use client";

import { CalendarClock, Hash, Package, Truck, X } from "lucide-react";
import type { MeliReturnRecord } from "@/lib/meli/types";
import StatusBadge from "./StatusBadge";

function formatDate(value: string | null) {
  if (!value) return "Sin informar";
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function ReturnDetail({ value, onClose, embedded = false }: { value: MeliReturnRecord; onClose?: () => void; embedded?: boolean }) {
  const content = (
    <div className={embedded ? "space-y-5" : "max-h-[90vh] overflow-y-auto p-5 sm:p-7"}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-zinc-400">Contenido esperado</p>
          <h2 className="mt-1 text-2xl font-black tracking-tight text-zinc-950">Devolución {value.returnId}</h2>
          <div className="mt-3"><StatusBadge value={value.displayStatus} /></div>
        </div>
        {onClose ? <button type="button" onClick={onClose} aria-label="Cerrar detalle" className="rounded-full border border-zinc-200 p-2 text-zinc-500 hover:bg-zinc-100"><X className="h-5 w-5" /></button> : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [Hash, "Claim", value.claimId], [Package, "Orden", value.orderId],
          [Truck, "Tracking", value.tracking ?? "Sin tracking"], [CalendarClock, "Actualizada", formatDate(value.updatedAt)],
        ].map(([Icon, label, data]) => {
          const IconComponent = Icon as typeof Hash;
          return <div key={String(label)} className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4"><IconComponent className="mb-2 h-4 w-4 text-zinc-400" /><p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">{String(label)}</p><p className="mt-1 break-all text-sm font-bold text-zinc-900">{String(data)}</p></div>;
        })}
      </div>

      <div className="space-y-3">
        {value.items.length ? value.items.map((item) => (
          <article key={item.id} className="grid gap-4 rounded-3xl border border-zinc-200 bg-white p-4 shadow-sm sm:grid-cols-[84px_1fr_auto] sm:items-center">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50">
              {/* La URL es externa y dinámica por publicación; no se proxifica para evitar ampliar el allowlist del servidor. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {item.imageUrl ? <img src={item.imageUrl} alt="" className="h-full w-full object-contain" /> : <Package className="h-8 w-8 text-zinc-300" />}
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-zinc-950">{item.title}</h3>
              <p className="mt-1 text-sm text-zinc-500">{item.variation || "Sin variación informada"}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-lg bg-zinc-950 px-3 py-1.5 font-mono text-sm font-black text-white">SKU {item.sku || "NO INFORMADO"}</span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Fuente: {item.skuSource}</span>
              </div>
            </div>
            <div className="rounded-2xl bg-[#fff8b8] px-5 py-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500">Cantidad esperada</p>
              <p className="text-3xl font-black text-zinc-950">{item.returnedQuantity ?? item.soldQuantity}</p>
            </div>
          </article>
        )) : <div className="rounded-2xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">Mercado Libre no informó productos para esta devolución.</div>}
      </div>

      {(value.reason || value.destination) ? <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 p-4"><p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Motivo</p><p className="mt-2 text-sm text-zinc-700">{value.reason || "Sin informar"}</p></div>
        <div className="rounded-2xl border border-zinc-200 p-4"><p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Destino</p><p className="mt-2 text-sm text-zinc-700">{value.destination || "Sin informar"}</p></div>
      </div> : null}
    </div>
  );
  if (embedded) return content;
  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/50 p-3 backdrop-blur-sm" role="dialog" aria-modal="true"><div className="w-full max-w-5xl rounded-[2rem] bg-white shadow-2xl">{content}</div></div>;
}
