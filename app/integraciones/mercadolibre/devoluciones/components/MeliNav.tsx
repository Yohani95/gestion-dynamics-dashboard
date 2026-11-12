"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListFilter, ScanLine } from "lucide-react";
import { useMeliAccount } from "./MeliAccountContext";

const items = [
  { label: "Lista de devoluciones", href: "/integraciones/mercadolibre/devoluciones", icon: ListFilter },
  { label: "Escanear paquete", href: "/integraciones/mercadolibre/devoluciones/escanear", icon: ScanLine },
];

export default function MeliNav() {
  const pathname = usePathname();
  const { appKey } = useMeliAccount();
  return (
    <nav aria-label="Devoluciones Mercado Libre" className="mb-5 flex gap-1 overflow-x-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-sm">
      {items.map(({ label, href, icon: Icon }) => {
        const active = pathname === href;
        return (
          <Link key={href} href={`${href}?account=${appKey}`} className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition ${active ? "bg-[#ffe600] text-zinc-950 shadow-sm" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950"}`}>
            <Icon className="h-4 w-4" aria-hidden />{label}
          </Link>
        );
      })}
    </nav>
  );
}
