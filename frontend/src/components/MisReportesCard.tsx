"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { MiReporte } from "@/lib/types";
import { etiquetaEstado } from "./DetalleCard";

function hace(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 3600) return `hace ${Math.max(1, Math.floor(s / 60))} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}

export default function MisReportesCard({ onVer, onCerrar }: { onVer: (r: MiReporte) => void; onCerrar: () => void }) {
  const q = useQuery({ queryKey: ["mios"], queryFn: api.misReportes, staleTime: 0, refetchOnMount: "always" });

  return (
    <div>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-bold">Mis reportes</h2>
          <p className="text-sm text-slate-600">Sigue el estado de lo que has reportado.</p>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">✕</button>
      </div>

      <ul className="mt-3 space-y-2">
        {q.isLoading && <li className="h-14 animate-pulse rounded-2xl bg-slate-200" />}
        {q.isError && <li className="text-sm text-rose-600">No se pudieron cargar tus reportes.</li>}
        {q.data?.length === 0 && <li className="rounded-2xl bg-slate-50 p-4 text-center text-sm text-slate-500">Aún no has reportado nada. ¡Toca «Reportar» para empezar!</li>}
        {q.data?.map((m) => {
          const e = etiquetaEstado(m.estado);
          const vigente = m.estado === "activo" || m.estado === "en_revision";
          return (
            <li key={m.id_reporte}>
              <button type="button" disabled={!vigente} onClick={() => onVer(m)}
                className="w-full rounded-2xl bg-white/70 p-3 text-left transition-colors enabled:hover:bg-indigo-50 disabled:cursor-default">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{m.incidente}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${e.clase}`}>{e.texto}</span>
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {m.provincia ?? "Panamá"} · {hace(m.creado_en)}
                  {m.votos_sigue > 0 && ` · ${m.votos_sigue} ${m.votos_sigue === 1 ? "confirmación" : "confirmaciones"}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
