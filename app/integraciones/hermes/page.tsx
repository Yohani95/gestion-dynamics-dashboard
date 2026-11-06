import Link from "next/link";
import { Activity, Boxes, ClipboardCheck, Route, RefreshCw, Store } from "lucide-react";

const cards = [
  { title: "Conciliación de pedidos", text: "Compara la cohorte VTEX contra HERMES, SAT, Dynamics y el destino final.", href: "/integraciones/hermes/pedidos", icon: Route },
  { title: "Trazabilidad de catálogo", text: "Busca por producto, SKU o EAN y confirma imágenes, payload y respuesta MODDO.", href: "/integraciones/hermes/catalogo", icon: Boxes },
  { title: "Ejecuciones y colas", text: "Inspecciona runs, errores, queue items y payloads sin consultas manuales.", href: "/integraciones/hermes/ejecuciones", icon: ClipboardCheck },
  { title: "Pickeo de tienda", text: "Mide aceptación, paso a pendiente de retiro y rechazos de The Line, HIT, Comercializadora y AndPac.", href: "/integraciones/hermes/pickeo", icon: Store },
];

export default function HermesPage() {
  return <div className="space-y-7">
    <section className="relative overflow-hidden rounded-3xl bg-zinc-950 px-6 py-8 text-white shadow-xl sm:px-9">
      <div className="absolute right-0 top-0 h-44 w-44 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="relative max-w-3xl">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.18em] text-emerald-300"><Activity className="h-3.5 w-3.5" />Control operativo</div>
        <h2 className="text-3xl font-black tracking-tight sm:text-4xl">VTEX → HERMES → SAT → Dynamics → destino</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Una vista única para localizar diferencias, revisar JSON y actuar sobre una ejecución con trazabilidad.</p>
      </div>
    </section>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{cards.map(({ title, text, href, icon: Icon }) => <Link key={href} href={href} className="group rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-zinc-400 hover:shadow-md"><Icon className="h-6 w-6 text-zinc-900" /><h3 className="mt-6 font-bold text-zinc-950">{title}</h3><p className="mt-2 text-sm leading-6 text-zinc-500">{text}</p><span className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-zinc-900">Abrir <RefreshCw className="h-3.5 w-3.5 transition group-hover:rotate-45" /></span></Link>)}</div>
  </div>;
}
