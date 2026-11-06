"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  ["Resumen", "/integraciones/hermes"],
  ["Pedidos", "/integraciones/hermes/pedidos"],
  ["Catálogo", "/integraciones/hermes/catalogo"],
  ["Ejecuciones", "/integraciones/hermes/ejecuciones"],
  ["Pickeo", "/integraciones/hermes/pickeo"],
];

export default function HermesNav() {
  const pathname = usePathname();
  return <nav aria-label="Módulo HERMES" className="mb-6 flex gap-1 overflow-x-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-sm">
    {items.map(([label, href]) => <Link key={href} href={href} className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition ${pathname === href ? "bg-zinc-950 text-white" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"}`}>{label}</Link>)}
  </nav>;
}
