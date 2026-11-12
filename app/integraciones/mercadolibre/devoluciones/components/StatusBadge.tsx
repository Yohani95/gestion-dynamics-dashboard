const colors: Record<string, string> = {
  "Entregada": "border-emerald-200 bg-emerald-50 text-emerald-800",
  "En transito": "border-sky-200 bg-sky-50 text-sky-800",
  "Anunciada": "border-amber-200 bg-amber-50 text-amber-900",
  "Cancelada/expirada": "border-zinc-200 bg-zinc-100 text-zinc-600",
  "Sin tracking": "border-orange-200 bg-orange-50 text-orange-800",
  "Con informacion incompleta": "border-rose-200 bg-rose-50 text-rose-800",
};

export default function StatusBadge({ value }: { value: string }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${colors[value] ?? "border-zinc-200 bg-zinc-50 text-zinc-700"}`}>{value}</span>;
}
