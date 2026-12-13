"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { admin } from "@/lib/api";
import { Cargando, ErrorMsg, Insignia, Tarjeta, Vacio, fecha } from "./comun";

const FILTROS = [
  { v: "vigente", t: "Vigentes" }, { v: "", t: "Todos" }, { v: "resuelto", t: "Resueltos" },
  { v: "rechazado", t: "Rechazados" }, { v: "expirado", t: "Vencidos" },
];

export default function Reportes() {
  const [estado, setEstado] = useState("vigente");
  const [denunciados, setDenunciados] = useState(false);
  const [texto, setTexto] = useState("");
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(texto.trim()), 350); return () => clearTimeout(t); }, [texto]);

  const lista = useQuery({
    queryKey: ["admin", "reportes", estado, denunciados, q],
    queryFn: () => admin.reportes({ estado: estado || undefined, denunciados, q: q || undefined }),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {FILTROS.map((f) => (
            <button key={f.v} type="button" className="chip" aria-pressed={estado === f.v} onClick={() => setEstado(f.v)}>{f.t}</button>
          ))}
          <label className="chip flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={denunciados} onChange={(e) => setDenunciados(e.target.checked)} /> Solo denunciados
          </label>
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por incidente, texto o correo…" aria-label="Buscar reportes"
            className="min-w-48 flex-1 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm" />
        </div>
        <div className="mt-3 space-y-2">
          {lista.isLoading && <Cargando />}
          {lista.isError && <ErrorMsg error={lista.error} />}
          {lista.data && lista.data.items.length === 0 && <Vacio texto="No hay reportes con estos filtros." />}
          {lista.data?.items.map((r) => (
            <button key={r.id_reporte} type="button" onClick={() => setAbierto(r.id_reporte)} className="block w-full text-left" aria-pressed={abierto === r.id_reporte}>
              <Tarjeta className={`transition hover:border-indigo-400 ${abierto === r.id_reporte ? "border-indigo-500 ring-2 ring-indigo-200" : ""}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">#{r.id_reporte} · {r.incidente}</span>
                  <Insignia estado={r.estado} vencido={r.vencido} />
                  {r.n_denuncias > 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">🚩 {r.n_denuncias}</span>}
                  {r.n_fotos > 0 && <span className="text-xs text-slate-500">📷 {r.n_fotos}</span>}
                </div>
                <p className="mt-1 text-xs text-slate-500">{r.provincia ?? "—"} · {fecha(r.creado_en)} · {r.autor.nombre} ({r.autor.reputacion} pts) · confianza {r.confianza}%</p>
                {r.descripcion && <p className="mt-1 line-clamp-2 break-words text-sm text-slate-700">{r.descripcion}</p>}
              </Tarjeta>
            </button>
          ))}
          {lista.data && <p className="text-center text-xs text-slate-400">Mostrando {lista.data.items.length} de {lista.data.total}</p>}
        </div>
      </div>
      {abierto !== null && <Detalle id={abierto} onCerrar={() => setAbierto(null)} />}
    </div>
  );
}

function Detalle({ id, onCerrar }: { id: number; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin", "reporte", id], queryFn: () => admin.reporte(id) });
  const cambiar = useMutation({
    mutationFn: (estado: "activo" | "resuelto" | "rechazado") => admin.estadoReporte(id, estado, nota.trim()),
    onSuccess: () => { setNota(""); setError(null); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo cambiar."),
  });
  const moderar = useMutation({
    mutationFn: (v: { id: number; accion: "aprobar" | "retirar" }) => admin.moderarFoto(v.id, v.accion),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo moderar."),
  });
  const d = q.data;
  const motivos = d ? Object.entries(d.denuncias.reduce<Record<string, number>>((a, x) => ({ ...a, [x.motivo]: (a[x.motivo] ?? 0) + 1 }), {})) : [];

  return (
    <aside className="lg:sticky lg:top-4 lg:self-start" aria-label="Detalle del reporte">
      <Tarjeta>
        <div className="flex items-start justify-between">
          <h3 className="font-bold">Reporte #{id}</h3>
          <button type="button" onClick={onCerrar} aria-label="Cerrar detalle" className="rounded-full p-1 text-slate-500 hover:bg-slate-100">✕</button>
        </div>
        {q.isLoading && <Cargando />}
        {q.isError && <ErrorMsg error={q.error} />}
        {d && (
          <div className="mt-2 space-y-3 text-sm">
            <p><span className="font-semibold">{d.incidente}</span> · {d.categoria} · {d.provincia ?? "—"} <Insignia estado={d.estado} /></p>
            {d.descripcion && <p className="break-words rounded-xl bg-slate-50 p-2">{d.descripcion}</p>}
            <p className="text-xs text-slate-500">
              Autor: {d.autor.nombre} {d.autor.apellido} · {d.autor.correo} · {d.autor.reputacion} pts{d.autor.baneado ? " · BANEADO" : ""}<br />
              Confianza {d.confianza}% · {d.votos_sigue} «sigue» · {d.votos_resuelto} «resuelto» · vence {fecha(d.expira_en)}<br />
              <a className="text-indigo-600 hover:underline" target="_blank" rel="noreferrer"
                href={`https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lon}#map=17/${d.lat}/${d.lon}`}>Ver ubicación ↗</a>
            </p>

            {d.fotos.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {d.fotos.filter((f) => f.url).map((f) => (
                  <figure key={f.id_foto} className="text-center">
                    <a href={f.url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={f.url} alt={`Foto ${f.id_foto}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
                    </a>
                    <figcaption className="mt-0.5 text-[10px] text-slate-500">{f.estado}</figcaption>
                    {f.estado !== "visible" && <button type="button" className="text-[11px] text-emerald-700 hover:underline" onClick={() => moderar.mutate({ id: f.id_foto, accion: "aprobar" })}>aprobar</button>}
                    {f.estado !== "retirada" && <button type="button" className="ml-1 text-[11px] text-rose-700 hover:underline" onClick={() => moderar.mutate({ id: f.id_foto, accion: "retirar" })}>retirar</button>}
                  </figure>
                ))}
              </div>
            )}

            {motivos.length > 0 && (
              <p className="text-xs"><span className="font-semibold">Denuncias:</span> {motivos.map(([m, n]) => `${m} ×${n}`).join(" · ")}</p>
            )}

            <ol className="space-y-1.5 border-l-2 border-slate-200 pl-3 text-xs text-slate-600" aria-label="Historial">
              {[...d.historial].reverse().map((h, i) => (
                <li key={i}>
                  <span className="font-semibold text-slate-800">{h.estado}</span> · {h.origen}{h.actor ? ` (${h.actor})` : ""} · {fecha(h.creado_en)}
                  {h.nota && <span className="block text-slate-500">«{h.nota}»</span>}
                </li>
              ))}
            </ol>

            <div className="border-t border-slate-200 pt-3">
              <label className="block text-xs font-semibold text-slate-500">
                Nota interna (queda en el historial)
                <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal text-slate-900" />
              </label>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <button type="button" disabled={cambiar.isPending || d.estado === "activo"} onClick={() => cambiar.mutate("activo")} className="btn bg-indigo-50 py-2 text-xs text-indigo-800 hover:bg-indigo-100 disabled:opacity-40">Reabrir</button>
                <button type="button" disabled={cambiar.isPending || d.estado === "resuelto"} onClick={() => cambiar.mutate("resuelto")} className="btn bg-emerald-50 py-2 text-xs text-emerald-800 hover:bg-emerald-100 disabled:opacity-40">Resuelto</button>
                <button type="button" disabled={cambiar.isPending || d.estado === "rechazado"} onClick={() => { if (confirm("¿Rechazar este reporte? Dejará de ser visible para todos.")) cambiar.mutate("rechazado"); }} className="btn bg-rose-50 py-2 text-xs text-rose-800 hover:bg-rose-100 disabled:opacity-40">Rechazar</button>
              </div>
              {error && <p className="mt-2 text-xs text-rose-600" role="alert">{error}</p>}
            </div>
          </div>
        )}
      </Tarjeta>
    </aside>
  );
}
