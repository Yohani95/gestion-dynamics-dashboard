"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import JsonViewer from "./JsonViewer";

type JsonModalProps = {
  title: string;
  subtitle?: string;
  value: unknown;
  secondaryTitle?: string;
  secondaryValue?: unknown;
  loading?: boolean;
  onClose: () => void;
};

export default function JsonModal({
  title,
  subtitle,
  value,
  secondaryTitle,
  secondaryValue,
  loading = false,
  onClose,
}: JsonModalProps) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-zinc-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-zinc-300 bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-black text-zinc-950 sm:text-base">{title}</p>
            {subtitle ? (
              <p className="mt-0.5 break-all text-xs font-medium text-zinc-600">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-300 bg-white p-2 text-zinc-700 hover:bg-zinc-100"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <p className="py-12 text-center text-sm font-medium text-zinc-600">Cargando JSON…</p>
          ) : (
            <>
              <JsonViewer value={value} tall />
              {secondaryValue !== undefined ? (
                <div className="space-y-2">
                  {secondaryTitle ? (
                    <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">
                      {secondaryTitle}
                    </p>
                  ) : null}
                  <JsonViewer value={secondaryValue} tall />
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
