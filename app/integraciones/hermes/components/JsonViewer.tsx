"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Search } from "lucide-react";

function normalizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return normalizeJsonValue(JSON.parse(trimmed), depth + 1);
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeJsonValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        normalizeJsonValue(item, depth + 1),
      ]),
    );
  }
  return value;
}

export default function JsonViewer({
  value,
  tall = false,
}: {
  value: unknown;
  tall?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const text = useMemo(
    () => JSON.stringify(normalizeJsonValue(value ?? null), null, 2),
    [value],
  );
  const lines = useMemo(() => text.split("\n"), [text]);
  const visible = query
    ? lines.filter((line) => line.toLowerCase().includes(query.toLowerCase()))
    : lines;

  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-zinc-500" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar en JSON"
          className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
        />
        <button
          type="button"
          onClick={copy}
          className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          aria-label="Copiar JSON"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
      <pre
        className={`overflow-auto p-4 text-xs leading-5 whitespace-pre-wrap break-words ${
          tall ? "max-h-[min(70vh,40rem)]" : "max-h-[32rem]"
        }`}
      >
        <code>{visible.join("\n")}</code>
      </pre>
    </div>
  );
}
