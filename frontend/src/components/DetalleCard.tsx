"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import type { EstadoReporte, MotivoDenuncia, ReporteProps, ResultadoVoto, TipoVoto } from "@/lib/types";

function hace(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "hace un momento";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}

function vigencia(iso: string): string {
  const h = (Date.parse(iso) - Date.now()) / 3_600_000;
  if (h <= 0) return "vence en breve";
  if (h < 1) return "vigente menos de 1 h";
  if (h < 48) return `vigente ~${Math.round(h)} h`;
  return `vigente ~${Math.round(h / 24)} d`;
}

const ESTADOS: Record<EstadoReporte, { texto: string; clase: string }> = {
  activo: { texto: "Activo", clase: "bg-emerald-100 text-emerald-800" },
  en_revision: { texto: "En revisión", clase: "bg-amber-100 text-amber-800" },
  resuelto: { texto: "Resuelto", clase: "bg-slate-200 text-slate-700" },
  expirado: { texto: "Vencido", clase: "bg-slate-200 text-slate-700" },
  rechazado: { texto: "Rechazado", clase: "bg-rose-100 text-rose-800" },
};
export const etiquetaEstado = (e: EstadoReporte) => ESTADOS[e];

const ORIGEN = { autor: "por quien lo reportó", comunidad: "por la comunidad", moderador: "por un moderador", sistema: "automático" } as const;
const TEXTO_ESTADO: Record<EstadoReporte, string> = {
  activo: "Reportado", en_revision: "En revisión", resuelto: "Marcado como resuelto", expirado: "Venció", rechazado: "Rechazado",
};
const MOTIVOS: { id: MotivoDenuncia; texto: string }[] = [
  { id: "falso", texto: "Es falso" }, { id: "duplicado", texto: "Está duplicado" },
  { id: "ofensivo", texto: "Es ofensivo" }, { id: "otro", texto: "Otro" },
];

type Props = {
  r: ReporteProps;
  coords: { lon: number; lat: number } | null;
  logueado: boolean;
  onCerrar: () => void;
  onNecesitaLogin: () => void;
  onPedirUbicacion: () => void;
  onVotado: (id: number, res: ResultadoVoto, tipo: TipoVoto) => void;
  avisar: (tipo: "ok" | "error" | "info", texto: string) => void;
};

export default function DetalleCard({ r, coords, logueado, onCerrar, onNecesitaLogin, onPedirUbicacion, onVotado, avisar }: Props) {
  const id = typeof r.id_reporte === "number" ? r.id_reporte : null;
  const qc = useQueryClient();
  const [denunciando, setDenunciando] = useState(false);
  const compartir = async () => {
    const url = `${window.location.origin}/r/${id}`;
    try {
      if (navigator.share) await navigator.share({ title: r.incidente as string | undefined, url });
      else { await navigator.clipboard.writeText(url); avisar("ok", "Enlace copiado."); }
    } catch { /* el usuario cancelo */ }
  };

  const det = useQuery({
    queryKey: ["detalle", id, logueado],
    queryFn: () => api.detalle(id!),
    enabled: id !== null,
    staleTime: 10_000,
  });
  const d = det.data;
  const estado = d?.estado ?? r.estado;
  const sigue = d?.votos_sigue ?? r.votos_sigue;
  const confianza = d?.confianza ?? r.confianza;

  const voto = useMutation({
    mutationFn: (tipo: TipoVoto) => api.votar(id!, tipo, coords!),
    onSuccess: (res, tipo) => {
      qc.invalidateQueries({ queryKey: ["detalle", id] });
      qc.invalidateQueries({ queryKey: ["mios"] });
      onVotado(id!, res, tipo);
    },
    onError: (e) => avisar("error", e instanceof ApiError ? e.message : "No se pudo registrar tu voto."),
  });
  const denuncia = useMutation({
    mutationFn: (m: MotivoDenuncia) => api.denunciar(id!, m),
    onSuccess: () => { setDenunciando(false); avisar("ok", "Gracias. Revisaremos este reporte."); },
    onError: (e) => { setDenunciando(false); avisar("error", e instanceof ApiError ? e.message : "No se pudo enviar la denuncia."); },
  });

  const e = ESTADOS[estado];
  const barra = confianza >= 70 ? "bg-emerald-500" : confianza >= 40 ? "bg-sky-500" : "bg-amber-500";
  const ocupado = voto.isPending || denuncia.isPending;

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-white" style={{ background: r.color }}>
            {r.categoria}
          </span>
          <h2 className="mt-2 text-lg font-bold">{r.incidente}</h2>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">✕</button>
      </div>

      {/* React escapa el texto: la descripcion nunca se interpreta como HTML */}
      {r.descripcion && <p className="mt-2 break-words text-sm text-slate-700">{r.descripcion}</p>}
      {d && d.fotos.length > 0 && <Galeria fotos={d.fotos} />}
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${e.clase}`}>{e.texto}</span>
        <span>{r.provincia ?? "Panamá"} · {r.pendiente ? "enviando…" : hace(r.creado_en)}</span>
        {!r.pendiente && estado !== "resuelto" && <span>· {vigencia(d?.expira_en ?? r.expira_en)}</span>}
      </p>

      {id !== null && (
        <>
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span title="Sube cuando otros vecinos confirman el reporte">Confianza {confianza}%</span>
              <span>{sigue === 0 ? "Sin confirmaciones aún" : `${sigue} ${sigue === 1 ? "vecino confirma" : "vecinos confirman"}`}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={confianza} aria-valuemin={0} aria-valuemax={100} aria-label="Confianza del reporte">
              <div className={`h-full rounded-full transition-all duration-500 ${barra}`} style={{ width: `${confianza}%` }} />
            </div>
          </div>

          {/* Acciones de la comunidad */}
          <div className="mt-4">
            {!logueado ? (
              <button type="button" onClick={onNecesitaLogin} className="btn w-full bg-slate-800 py-2.5 text-sm text-white hover:bg-slate-900">
                Inicia sesión para confirmar o cerrar
              </button>
            ) : d?.es_mio ? (
              <button type="button" disabled={ocupado} onClick={() => voto.mutate("resuelto")}
                className="btn w-full bg-emerald-600 py-2.5 text-sm text-white hover:bg-emerald-700 disabled:opacity-50">
                ✅ Ya se resolvió, cerrar mi reporte
              </button>
            ) : !coords ? (
              <button type="button" onClick={onPedirUbicacion} className="btn w-full bg-slate-100 py-2.5 text-sm hover:bg-slate-200">
                📍 Activa tu ubicación para confirmar
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={ocupado} aria-pressed={d?.mi_voto === "sigue"} onClick={() => voto.mutate("sigue")}
                  className={`btn py-2.5 text-sm disabled:opacity-50 ${d?.mi_voto === "sigue" ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-800 hover:bg-indigo-100"}`}>
                  👀 Sigue ahí
                </button>
                {estado !== "resuelto" && (
                  <button type="button" disabled={ocupado} aria-pressed={d?.mi_voto === "resuelto"} onClick={() => voto.mutate("resuelto")}
                    className={`btn py-2.5 text-sm disabled:opacity-50 ${d?.mi_voto === "resuelto" ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"}`}>
                    ✅ Ya se resolvió
                  </button>
                )}
              </div>
            )}
            {logueado && coords && !d?.es_mio && <p className="mt-1.5 text-center text-[11px] text-slate-400">Debes estar a menos de 500 m del lugar.</p>}
          </div>

          {d && d.derivado_a.length > 0 && (
            <p className="mt-3 rounded-xl bg-indigo-50 px-3 py-2 text-xs text-indigo-900">📨 Notificado a <strong>{d.derivado_a.join(", ")}</strong></p>
          )}
          <button type="button" onClick={compartir} className="mt-3 text-xs text-indigo-600 hover:underline">🔗 Copiar enlace para compartir</button>

          {/* Linea de tiempo */}
          {d && d.historial.length > 0 && (
            <ol className="mt-4 space-y-2 border-l-2 border-slate-200 pl-3" aria-label="Historial del reporte">
              {[...d.historial].reverse().map((h, i) => (
                <li key={i} className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">{TEXTO_ESTADO[h.estado]}</span> {ORIGEN[h.origen]} · {hace(h.creado_en)}
                </li>
              ))}
            </ol>
          )}

          {/* Denuncia */}
          {logueado && d && !d.es_mio && (
            <div className="mt-4 border-t border-slate-200 pt-3">
              {!denunciando ? (
                <button type="button" onClick={() => setDenunciando(true)} className="text-xs text-slate-500 hover:text-rose-700 hover:underline">
                  🚩 Denunciar este reporte
                </button>
              ) : (
                <div>
                  <p className="text-xs font-semibold text-slate-600">¿Qué le pasa a este reporte?</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {MOTIVOS.map((m) => (
                      <button key={m.id} type="button" disabled={ocupado} className="chip" onClick={() => denuncia.mutate(m.id)}>{m.texto}</button>
                    ))}
                    <button type="button" className="px-2 text-xs text-slate-500 hover:underline" onClick={() => setDenunciando(false)}>Cancelar</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Galeria({ fotos }: { fotos: { id_foto: number; estado: string; url: string }[] }) {
  const [abierta, setAbierta] = useState<string | null>(null);
  useEffect(() => {
    if (!abierta) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && setAbierta(null);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [abierta]);
  return (
    <>
      <ul className="mt-3 flex gap-2" aria-label="Fotos del reporte">
        {fotos.map((f, i) => (
          <li key={f.id_foto} className="relative">
            <button type="button" onClick={() => setAbierta(f.url)} aria-label={`Ampliar foto ${i + 1}`}
              className="block size-20 overflow-hidden rounded-xl bg-slate-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url} alt={`Foto ${i + 1} del reporte`} loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
            </button>
            {f.estado === "pendiente" && (
              <span className="absolute inset-x-0 bottom-0 rounded-b-xl bg-amber-500/90 py-0.5 text-center text-[10px] font-semibold text-white">En revisión</span>
            )}
          </li>
        ))}
      </ul>
      {abierta && (
        <div role="dialog" aria-label="Foto ampliada" className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onClick={() => setAbierta(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={abierta} alt="Foto ampliada del reporte" referrerPolicy="no-referrer" className="max-h-full max-w-full rounded-xl object-contain" />
          <button type="button" aria-label="Cerrar" className="absolute right-4 top-4 grid size-10 place-items-center rounded-full bg-white/20 text-white">✕</button>
        </div>
      )}
    </>
  );
}
