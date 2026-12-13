"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { TIEMPOS, type Tiempo } from "@/lib/filtros";
import { colorDe } from "@/lib/geo";

type Props = {
  categoria: string | null;
  tiempo: Tiempo;
  total: number;
  onCategoria: (c: string | null) => void;
  onTiempo: (t: Tiempo) => void;
};

/** Filtros del mapa: tipo de reporte y antiguedad. Se aplican al instante, sin recargar nada. */
export default function FiltrosBar({ categoria, tiempo, total, onCategoria, onTiempo }: Props) {
  const cats = useQuery({ queryKey: ["categorias"], queryFn: api.categorias, staleTime: 60 * 60_000 });

  return (
    <div className="vidrio flex max-w-full items-center gap-1.5 overflow-x-auto rounded-full p-1.5" role="group" aria-label="Filtros del mapa">
      <div className="flex shrink-0 rounded-full bg-slate-100/80 p-0.5" role="radiogroup" aria-label="Antigüedad">
        {TIEMPOS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={tiempo === t.id} onClick={() => onTiempo(t.id)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${tiempo === t.id ? "bg-indigo-600 text-white shadow" : "text-slate-600 hover:bg-white"}`}>
            {t.etiqueta}
          </button>
        ))}
      </div>
      <span className="mx-0.5 h-5 w-px shrink-0 bg-slate-300" aria-hidden />
      <button type="button" aria-pressed={categoria === null} onClick={() => onCategoria(null)}
        className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${categoria === null ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-white"}`}>
        Todas
      </button>
      {cats.data?.map((c) => (
        <button key={c.id_categoria} type="button" aria-pressed={categoria === c.nombre} onClick={() => onCategoria(categoria === c.nombre ? null : c.nombre)}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${categoria === c.nombre ? "text-white" : "text-slate-600 hover:bg-white"}`}
          style={categoria === c.nombre ? { background: colorDe(c.nombre) } : undefined}>
          <span className="size-2 rounded-full" style={{ background: colorDe(c.nombre) }} aria-hidden />
          {c.nombre}
        </button>
      ))}
      <span className="shrink-0 pl-1 pr-2 text-xs font-medium text-slate-500" aria-live="polite">{total} {total === 1 ? "reporte" : "reportes"}</span>
    </div>
  );
}
