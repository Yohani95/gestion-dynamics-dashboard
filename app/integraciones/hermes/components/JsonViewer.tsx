"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Search } from "lucide-react";

export default function JsonViewer({ value }: { value: unknown }) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => JSON.stringify(value ?? null, null, 2), [value]);
  const lines = useMemo(() => text.split("\n"), [text]);
  const visible = query ? lines.filter((line) => line.toLowerCase().includes(query.toLowerCase())) : lines;
  async function copy() { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1200); }
  return <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100">
    <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2">
      <Search className="h-4 w-4 text-zinc-500" />
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar en JSON" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600" />
      <button onClick={copy} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white" aria-label="Copiar JSON">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</button>
    </div>
    <pre className="max-h-[32rem] overflow-auto p-4 text-xs leading-5"><code>{visible.join("\n")}</code></pre>
  </div>;
}
