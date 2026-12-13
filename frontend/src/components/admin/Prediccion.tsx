"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { admin, api } from "@/lib/api";
import type { NivelRiesgo } from "@/lib/types";
import { Cargando, ErrorMsg, Tarjeta, Vacio, fecha } from "./comun";

const DIAS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const COLOR: Record<NivelRiesgo, string> = { bajo: "bg-yellow-100 text-yellow-900", medio: "bg-orange-100 text-orange-900", alto: "bg-rose-100 text-rose-800" };
const TENDENCIA = { sube: "▲ sube", baja: "▼ baja", estable: "● estable" } as const;
const osm = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=15/${lat}/${lon}`;

export default function Prediccion({ esAdmin }: { esAdmin: boolean }) {
  const qc = useQueryClient();
  const [categoria, setCategoria] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const cats = useQuery({ queryKey: ["categorias"], queryFn: api.categorias, staleTime: 60 * 60_000 });
  const q = useQuery({ queryKey: ["admin", "prediccion", categoria], queryFn: () => admin.prediccion(categoria || undefined), staleTime: 60_000 });
  const recalcular = useMutation({
    mutationFn: admin.refrescarPrediccion,
    onSuccess: (r) => { setAviso(`Listo: ${r.filas} celdas recalculadas.`); qc.invalidateQueries({ queryKey: ["admin", "prediccion"] }); qc.invalidateQueries({ queryKey: ["riesgo"] }); },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo recalcular."),
  });

  const d = q.data;
  const maxHora = Math.max(1, ...(d?.patrones.por_hora ?? [0]));
  const maxDia = Math.max(1, ...(d?.patrones.por_dia ?? [0]));
  const b = d?.backtest;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-slate-600">
          Zonas de riesgo calculadas con el historial de reportes: celdas de ~{d?.parametros.celda_km ?? 1.1} km donde cada reporte pesa más si es reciente
          (vida media de {d?.parametros.vida_media_dias ?? 30} días) y confiable. Se recalcula cada hora.
        </p>
        <select aria-label="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="">Todas las categorías</option>
          {cats.data?.map((c) => <option key={c.id_categoria} value={c.nombre}>{c.nombre}</option>)}
        </select>
        {esAdmin && (
          <button type="button" disabled={recalcular.isPending} onClick={() => recalcular.mutate()} className="btn bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-60">
            {recalcular.isPending ? "Recalculando…" : "↻ Recalcular ahora"}
          </button>
        )}
      </div>
      {aviso && <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-800" role="status">{aviso}</p>}

      {q.isLoading && <Cargando />}
      {q.isError && <ErrorMsg error={q.error} />}
      {d && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Tarjeta>
              <h3 className="text-sm font-bold">Zonas de mayor riesgo</h3>
              {d.celdas.length === 0 ? <div className="mt-3"><Vacio texto="Aún no hay historial suficiente." /></div> : (
                <ol className="mt-3 divide-y divide-slate-100">
                  {d.celdas.map((c, i) => (
                    <li key={`${c.lon}-${c.lat}`} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-5 text-right text-xs text-slate-400">{i + 1}</span>
                      <span className={`w-12 rounded-full px-2 py-0.5 text-center text-xs font-bold ${COLOR[c.nivel]}`} title={`Nivel ${c.nivel}`}>{c.riesgo}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{c.provincia ?? "Fuera de provincias"} · {c.categoria_top}</p>
                        <p className="text-xs text-slate-500">{c.reportes} {c.reportes === 1 ? "reporte" : "reportes"} ({c.recientes} en 30 días) · último {fecha(c.ultimo_reporte)}</p>
                      </div>
                      <a href={osm(c.lat, c.lon)} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-indigo-600 hover:underline">Ver mapa ↗</a>
                    </li>
                  ))}
                </ol>
              )}
            </Tarjeta>

            <Tarjeta>
              <h3 className="text-sm font-bold">Focos de actividad <span className="font-normal text-slate-500">(últimos {d.parametros.foco_dias} días, mín. {d.parametros.foco_min_reportes} reportes)</span></h3>
              {d.focos.length === 0 ? <div className="mt-3"><Vacio texto="No hay focos: los reportes están dispersos." /></div> : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {d.focos.map((f) => (
                    <li key={`${f.lon}-${f.lat}`} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-10 rounded-full bg-indigo-100 px-2 py-0.5 text-center text-xs font-bold text-indigo-800">{f.reportes}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{f.provincia ?? "Fuera de provincias"} · {f.categoria_top}</p>
                        <p className="text-xs text-slate-500">
                          {TENDENCIA[f.tendencia]} · {f.ultimos_7d} esta semana vs {f.previos_7d} la anterior
                        </p>
                      </div>
                      <a href={osm(f.lat, f.lon)} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-indigo-600 hover:underline">Ver mapa ↗</a>
                    </li>
                  ))}
                </ul>
              )}
            </Tarjeta>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Tarjeta>
              <h3 className="text-sm font-bold">¿Cuándo se reporta? <span className="font-normal text-slate-500">(hora de Panamá, 180 días, {d.patrones.total} reportes)</span></h3>
              <div className="mt-3 flex h-28 items-end gap-0.5" role="img" aria-label="Reportes por hora del día">
                {d.patrones.por_hora.map((n, h) => (
                  <div key={h} className="flex-1 rounded-t bg-indigo-400" style={{ height: `${Math.max(2, (n / maxHora) * 100)}%` }} title={`${h}:00 — ${n}`} />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-slate-400"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div>
              <div className="mt-4 flex h-16 items-end gap-2" role="img" aria-label="Reportes por día de la semana">
                {d.patrones.por_dia.map((n, i) => (
                  <div key={i} className="flex flex-1 flex-col items-center gap-1">
                    <div className="w-full rounded-t bg-emerald-400" style={{ height: `${Math.max(3, (n / maxDia) * 100)}%` }} title={`${DIAS[i]} — ${n}`} />
                    <span className="text-[10px] text-slate-500">{DIAS[i]}</span>
                  </div>
                ))}
              </div>
            </Tarjeta>

            <Tarjeta>
              <h3 className="text-sm font-bold">¿Qué tan bien predice?</h3>
              {b && b.suficiente && b.tasa_modelo !== null ? (
                <>
                  <p className="mt-2 text-sm text-slate-600">
                    Con los datos de hace {b.dias} días, las {b.celdas_evaluadas} celdas de mayor riesgo recibieron reportes después en el{" "}
                    <strong>{Math.round(b.tasa_modelo * 100)}%</strong> de los casos ({b.aciertos} de {b.celdas_evaluadas}), frente al{" "}
                    <strong>{Math.round((b.tasa_base ?? 0) * 100)}%</strong> de todas las celdas con historial ({b.celdas_con_historial}).
                  </p>
                  <p className={`mt-2 text-sm font-semibold ${b.tasa_modelo > (b.tasa_base ?? 0) ? "text-emerald-700" : "text-amber-700"}`}>
                    {b.tasa_modelo > (b.tasa_base ?? 0) ? "El modelo supera al azar." : "El modelo aún no supera al azar."}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-slate-500">
                  Todavía no hay datos suficientes para medirlo: hacen falta al menos 10 celdas con historial de hace {b?.dias ?? 30} días
                  (hay {b?.celdas_con_historial ?? 0}). A medida que crezca el historial, aquí verás si el modelo acierta más que el azar.
                </p>
              )}
              <p className="mt-3 text-xs text-slate-400">
                Índice de riesgo = 100 × (1 − e<sup>−puntaje/3</sup>). Bajo &lt; 34 · Medio 34–66 · Alto ≥ 67.
                {d.generado_en && ` Calculado ${fecha(d.generado_en)}.`}
              </p>
            </Tarjeta>
          </div>
        </>
      )}
    </div>
  );
}
