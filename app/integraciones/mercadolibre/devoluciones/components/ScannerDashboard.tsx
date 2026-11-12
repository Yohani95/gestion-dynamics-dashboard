"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import { Camera, Keyboard, PackageX, ScanBarcode, Search, X } from "lucide-react";
import type { MeliReturnRecord } from "@/lib/meli/types";
import ReturnDetail from "./ReturnDetail";
import { useMeliAccount } from "./MeliAccountContext";

function cameraErrorMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "Permiso de cámara rechazado. Habilítalo en la configuración del navegador.";
    if (error.name === "NotFoundError") return "No se encontró una cámara disponible en este dispositivo.";
    if (error.name === "NotReadableError") return "La cámara está siendo utilizada por otra aplicación.";
  }
  return "No fue posible iniciar la cámara. Verifica el permiso y que estés usando HTTPS.";
}

export default function ScannerDashboard() {
  const { appKey } = useMeliAccount();
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const codeHandledRef = useRef(false);
  const [value, setValue] = useState("");
  const [results, setResults] = useState<MeliReturnRecord[]>([]);
  const [selected, setSelected] = useState<MeliReturnRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const focusScannerInput = useCallback((delay = 0) => {
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, delay);
  }, []);

  useEffect(() => { focusScannerInput(); }, [focusScannerInput]);

  const lookup = useCallback(async (rawValue: string) => {
    const query = rawValue.trim();
    if (!query) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    setSelected(null);
    try {
      const response = await fetch(`/api/meli/returns/lookup?appKey=${appKey}&tracking=${encodeURIComponent(query)}`, { cache: "no-store" });
      const payload = await response.json() as { items?: MeliReturnRecord[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "No fue posible buscar el paquete.");
      const matches = payload.items ?? [];
      setResults(matches);
      if (matches.length === 1) setSelected(matches[0]);
    } catch (requestError) {
      setResults([]);
      setError(requestError instanceof Error ? requestError.message : "Error inesperado.");
    } finally {
      setLoading(false);
      focusScannerInput(50);
    }
  }, [appKey, focusScannerInput]);

  useEffect(() => {
    setValue(""); setResults([]); setSelected(null); setSearched(false); setError(null); setCameraOpen(false);
    focusScannerInput(50);
  }, [appKey, focusScannerInput]);

  function closeCamera() {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    setCameraOpen(false);
    focusScannerInput(50);
  }

  useEffect(() => {
    if (!cameraOpen) return;
    let cancelled = false;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    codeHandledRef.current = false;
    setCameraStarting(true);
    setCameraError(null);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCameraOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);

    async function startCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("camera-unavailable");
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const video = videoRef.current;
        if (!video) throw new Error("video-unavailable");
        const controls = await reader.decodeFromConstraints(
          {
            audio: false,
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          },
          video,
          (result, _decodeError, activeControls) => {
            if (!result || codeHandledRef.current) return;
            const scannedValue = result.getText().trim();
            if (!scannedValue) return;
            codeHandledRef.current = true;
            navigator.vibrate?.(100);
            activeControls.stop();
            scannerControlsRef.current = null;
            setValue(scannedValue);
            setCameraOpen(false);
            void lookup(scannedValue);
          },
        );
        if (cancelled) controls.stop();
        else scannerControlsRef.current = controls;
      } catch (startError) {
        if (!cancelled) setCameraError(cameraErrorMessage(startError));
      } finally {
        if (!cancelled) setCameraStarting(false);
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      scannerControlsRef.current?.stop();
      scannerControlsRef.current = null;
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cameraOpen, lookup]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    inputRef.current?.select();
    void lookup(value);
  }

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-[2rem] border border-zinc-800 bg-zinc-950 text-white shadow-xl">
        <div className="grid lg:grid-cols-[1fr_0.75fr]">
          <div className="p-6 sm:p-9"><div className="inline-flex items-center gap-2 rounded-full border border-[#ffe600]/30 bg-[#ffe600]/10 px-3 py-1.5 text-xs font-black uppercase tracking-widest text-[#ffe600]"><ScanBarcode className="h-4 w-4" />Modo escáner</div><h2 className="mt-5 text-3xl font-black tracking-tight sm:text-5xl">Escanea. Verifica. Abre.</h2><p className="mt-3 max-w-xl text-sm leading-6 text-zinc-400">Usa el tracking de la etiqueta con una pistola, la cámara del celular o ingreso manual.</p></div>
          <div className="relative min-h-48 overflow-hidden bg-[#ffe600]"><div className="absolute left-1/2 top-1/2 h-40 w-72 -translate-x-1/2 -translate-y-1/2 rounded-[2rem] border-4 border-zinc-950/80"><span className="absolute -left-1 -top-1 h-8 w-8 border-l-8 border-t-8 border-zinc-950" /><span className="absolute -bottom-1 -right-1 h-8 w-8 border-b-8 border-r-8 border-zinc-950" /><span className="absolute left-4 right-4 top-1/2 h-1 -translate-y-1/2 bg-rose-500 shadow-[0_0_16px_rgba(244,63,94,0.9)]" /></div></div>
        </div>
      </section>

      <form onSubmit={submit} className="rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-7">
        <label htmlFor="tracking" className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-zinc-400"><Keyboard className="h-4 w-4" />Código del paquete</label>
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="relative flex-1"><ScanBarcode className="absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-zinc-400" /><input ref={inputRef} id="tracking" autoComplete="off" enterKeyHint="search" value={value} onFocus={(event) => event.currentTarget.select()} onClick={(event) => event.currentTarget.select()} onChange={(event) => setValue(event.target.value)} placeholder="Escanea o escribe el tracking" className="h-16 w-full rounded-2xl border-2 border-zinc-200 bg-zinc-50 pl-14 pr-4 font-mono text-lg font-black uppercase tracking-wider text-zinc-950 outline-none transition focus:border-[#ffe600] focus:bg-white focus:ring-4 focus:ring-[#ffe600]/20" /></div>
          <div className="grid grid-cols-2 gap-3 lg:flex">
            <button type="button" onClick={() => setCameraOpen(true)} className="inline-flex h-16 items-center justify-center gap-2 rounded-2xl bg-[#ffe600] px-5 font-black text-zinc-950 transition hover:bg-[#f3dc00] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#ffe600]/30"><Camera className="h-5 w-5" />Usar cámara</button>
            <button type="submit" disabled={loading || !value.trim()} className="inline-flex h-16 items-center justify-center gap-2 rounded-2xl bg-zinc-950 px-7 font-black text-white transition hover:bg-zinc-800 disabled:opacity-40"><Search className="h-5 w-5" />{loading ? "Buscando…" : "Identificar"}</button>
          </div>
        </div>
        <p className="mt-3 text-xs text-zinc-400">La pistola debe enviar Enter. En celular, pulsa “Usar cámara” y apunta al código de la etiqueta.</p>
      </form>

      {error ? <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</div> : null}
      {searched && !loading && results.length === 0 && !error ? <section className="rounded-3xl border-2 border-dashed border-zinc-300 bg-white px-6 py-14 text-center"><PackageX className="mx-auto h-12 w-12 text-zinc-300" /><h3 className="mt-4 text-xl font-black text-zinc-900">Paquete no identificado</h3><p className="mt-2 text-sm text-zinc-500">No encontramos “{value}”. Conservamos el código para que puedas revisarlo o volver a intentar.</p></section> : null}
      {results.length > 1 && !selected ? <section className="rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm"><h3 className="font-black text-zinc-950">Se encontraron {results.length} coincidencias</h3><p className="mt-1 text-sm text-zinc-500">Selecciona la devolución correcta.</p><div className="mt-4 grid gap-3 sm:grid-cols-2">{results.map((item) => <button type="button" key={item.id} onClick={() => setSelected(item)} className="rounded-2xl border border-zinc-200 p-4 text-left hover:border-zinc-500"><p className="font-bold text-zinc-950">Return {item.returnId}</p><p className="mt-1 font-mono text-xs text-zinc-500">{item.tracking || item.shipmentId}</p></button>)}</div></section> : null}
      {selected ? <section className="rounded-[2rem] border border-zinc-200 bg-white p-5 shadow-lg sm:p-7"><ReturnDetail value={selected} embedded /></section> : null}

      {cameraOpen ? (
        <div className="fixed inset-0 z-[100] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-labelledby="camera-title">
          <header className="flex items-center justify-between gap-4 border-b border-white/10 bg-zinc-950 px-4 py-4 sm:px-6">
            <div><p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#ffe600]">Cámara trasera</p><h3 id="camera-title" className="mt-1 text-lg font-black">Apunta al código del bulto</h3></div>
            <button type="button" onClick={closeCamera} aria-label="Cerrar cámara" className="grid h-11 w-11 place-items-center rounded-full border border-white/20 bg-white/10 transition hover:bg-white/20"><X className="h-5 w-5" /></button>
          </header>
          <div className="relative flex-1 overflow-hidden bg-zinc-950">
            <video ref={videoRef} autoPlay muted playsInline className="h-full w-full object-cover" />
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,.5),transparent_25%,transparent_75%,rgba(0,0,0,.65))]" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 h-44 w-[min(84vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded-3xl border-2 border-[#ffe600] shadow-[0_0_0_9999px_rgba(0,0,0,.22)]"><span className="absolute left-3 right-3 top-1/2 h-0.5 bg-rose-500 shadow-[0_0_14px_rgba(244,63,94,.95)]" /></div>
            <div className="absolute inset-x-4 bottom-6 mx-auto max-w-lg rounded-2xl border border-white/15 bg-zinc-950/85 p-4 text-center backdrop-blur">
              {cameraError ? <p className="text-sm font-bold text-rose-300">{cameraError}</p> : <p className="text-sm font-bold">{cameraStarting ? "Iniciando cámara…" : "Mantén el código dentro del recuadro"}</p>}
              <p className="mt-1 text-xs text-zinc-400">La búsqueda se ejecutará automáticamente al detectar el código.</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
