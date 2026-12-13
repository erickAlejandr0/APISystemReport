"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { colorDe } from "@/lib/geo";
import { MAX_FOTOS, prepararFoto } from "@/lib/imagen";
import type { Categoria, Incidente } from "@/lib/types";

export type Envio = { incidente: Incidente; categoria: Categoria; descripcion: string; fotos: Blob[] };

type Props = {
  pin: { lon: number; lat: number } | null;
  provinciaPin: string | null;
  enviando: boolean;
  onEnviar: (e: Envio) => void;
  onCerrar: () => void;
};

export default function ReportCard({ pin, provinciaPin, enviando, onEnviar, onCerrar }: Props) {
  const [categoria, setCategoria] = useState<Categoria | null>(null);
  const [incidente, setIncidente] = useState<Incidente | null>(null);
  const [descripcion, setDescripcion] = useState("");
  const [fotos, setFotos] = useState<{ blob: Blob; vista: string }[]>([]);
  const [procesando, setProcesando] = useState(false);
  const [errorFoto, setErrorFoto] = useState<string | null>(null);
  const fotosRef = useRef(fotos);
  fotosRef.current = fotos;
  useEffect(() => () => fotosRef.current.forEach((f) => URL.revokeObjectURL(f.vista)), []);

  async function elegir(archivos: FileList | null) {
    if (!archivos?.length) return;
    setErrorFoto(null);
    setProcesando(true);
    try {
      const nuevas: { blob: Blob; vista: string }[] = [];
      for (const a of Array.from(archivos).slice(0, MAX_FOTOS - fotos.length)) {
        const blob = await prepararFoto(a);
        nuevas.push({ blob, vista: URL.createObjectURL(blob) });
      }
      setFotos((f) => [...f, ...nuevas]);
    } catch (e) {
      setErrorFoto(e instanceof Error ? e.message : "No se pudo procesar la foto.");
    } finally {
      setProcesando(false);
    }
  }
  function quitarFoto(i: number) {
    URL.revokeObjectURL(fotos[i].vista);
    setFotos((f) => f.filter((_, j) => j !== i));
  }

  const cats = useQuery({ queryKey: ["categorias"], queryFn: api.categorias, staleTime: 60 * 60_000 });
  const incs = useQuery({
    queryKey: ["incidentes", categoria?.id_categoria],
    queryFn: () => api.incidentes(categoria!.id_categoria),
    enabled: !!categoria,
    staleTime: 60 * 60_000,
  });

  const listo = !!(categoria && incidente && pin) && !enviando && !procesando;

  return (
    <div>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-bold">Nuevo reporte</h2>
          <p className="text-sm text-slate-600">Elige el tipo, confirma el lugar y envía.</p>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">✕</button>
      </div>

      <Seccion titulo="1 · Categoría">
        {cats.isLoading && <Cargando />}
        {cats.isError && <p className="text-sm text-rose-600">No se pudieron cargar las categorías.</p>}
        {cats.data?.map((c) => (
          <button key={c.id_categoria} type="button" className="chip" aria-pressed={categoria?.id_categoria === c.id_categoria}
            onClick={() => { setCategoria(c); setIncidente(null); }}>
            <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: colorDe(c.nombre) }} />
            {c.nombre}
          </button>
        ))}
      </Seccion>

      {categoria && (
        <Seccion titulo="2 · Incidente">
          {incs.isLoading && <Cargando />}
          {incs.data?.map((i) => (
            <button key={i.id_incidente} type="button" className="chip" aria-pressed={incidente?.id_incidente === i.id_incidente} onClick={() => setIncidente(i)}>
              {i.nombre}
            </button>
          ))}
        </Seccion>
      )}

      {incidente && (
        <>
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">3 · Lugar</p>
            <p className={`mt-1 rounded-xl px-3 py-2 text-sm ${pin ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
              {pin ? `📍 ${provinciaPin ?? "Panamá"} · toca el mapa para mover el pin` : "Toca el mapa para marcar el lugar exacto"}
            </p>
          </div>
          <div className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Fotos (opcional)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {fotos.map((f, i) => (
                <div key={f.vista} className="relative size-16 overflow-hidden rounded-xl bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.vista} alt={`Foto ${i + 1}`} className="size-full object-cover" />
                  <button type="button" onClick={() => quitarFoto(i)} aria-label={`Quitar foto ${i + 1}`}
                    className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/60 text-[11px] text-white">✕</button>
                </div>
              ))}
              {fotos.length < MAX_FOTOS && (
                <label className="grid size-16 cursor-pointer place-items-center rounded-xl border border-dashed border-slate-300 text-xl text-slate-400 hover:border-indigo-500 hover:text-indigo-600 focus-within:outline focus-within:outline-2 focus-within:outline-indigo-600">
                  {procesando ? <span className="text-xs">…</span> : "📷"}
                  <input type="file" accept="image/*" multiple className="sr-only" disabled={procesando}
                    onChange={(e) => { void elegir(e.target.files); e.target.value = ""; }} aria-label="Añadir foto" />
                </label>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-400">Hasta {MAX_FOTOS}. Se quita la ubicación y los datos del teléfono de la foto.</p>
            {errorFoto && <p className="mt-1 text-xs text-rose-600">{errorFoto}</p>}
          </div>
          <label className="mt-3 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Detalle (opcional)
            <textarea
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              maxLength={280}
              rows={2}
              placeholder="Ej.: frente a la parada, bache de unos 50 cm"
              className="mt-1 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900"
            />
            <span className="block text-right text-[11px] font-normal normal-case text-slate-400">{descripcion.length}/280</span>
          </label>
        </>
      )}

      <button
        type="button"
        disabled={!listo}
        onClick={() => categoria && incidente && onEnviar({ categoria, incidente, descripcion: descripcion.trim(), fotos: fotos.map((f) => f.blob) })}
        className="btn mt-3 w-full bg-indigo-600 py-3 text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {enviando ? "Enviando…" : "Enviar reporte"}
      </button>
    </div>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{titulo}</p>
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
const Cargando = () => <div className="h-8 w-40 animate-pulse rounded-full bg-slate-200" />;
