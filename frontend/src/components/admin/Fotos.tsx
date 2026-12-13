"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { admin } from "@/lib/api";
import { Cargando, ErrorMsg, Tarjeta, Vacio, fecha } from "./comun";

const ESTADOS = [{ v: "pendiente", t: "Por revisar" }, { v: "visible", t: "Aprobadas" }, { v: "retirada", t: "Retiradas" }] as const;

export default function Fotos() {
  const qc = useQueryClient();
  const [estado, setEstado] = useState<(typeof ESTADOS)[number]["v"]>("pendiente");
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin", "fotos", estado], queryFn: () => admin.fotos(estado) });
  const m = useMutation({
    mutationFn: (v: { id: number; accion: "aprobar" | "retirar" }) => admin.moderarFoto(v.id, v.accion),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo moderar."),
  });

  return (
    <div>
      <div className="flex gap-2">
        {ESTADOS.map((e) => <button key={e.v} type="button" className="chip" aria-pressed={estado === e.v} onClick={() => setEstado(e.v)}>{e.t}</button>)}
      </div>
      {error && <p className="mt-2 text-sm text-rose-600" role="alert">{error}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {q.isLoading && <Cargando />}
        {q.isError && <ErrorMsg error={q.error} />}
        {q.data?.length === 0 && <div className="col-span-full"><Vacio texto={estado === "pendiente" ? "No hay fotos por revisar. 🎉" : "No hay fotos en este estado."} /></div>}
        {q.data?.map((f) => (
          <Tarjeta key={f.id_foto} className="flex flex-col gap-2 p-3">
            {f.url ? (
              <a href={f.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url} alt={`Foto del reporte ${f.id_reporte}`} loading="lazy" className="aspect-[4/3] w-full rounded-xl bg-slate-100 object-cover" />
              </a>
            ) : <div className="grid aspect-[4/3] place-items-center rounded-xl bg-slate-100 text-xs text-slate-500">Sin vista previa</div>}
            <p className="text-sm font-semibold">Reporte #{f.id_reporte} · {f.incidente}</p>
            <p className="text-xs text-slate-500">{f.autor.nombre} · {f.autor.reputacion} pts{f.autor.baneado ? " · baneado" : ""} · {fecha(f.creado_en)}</p>
            {f.nota && <p className="text-xs text-slate-500">«{f.nota}»</p>}
            <div className="mt-auto grid grid-cols-2 gap-2">
              <button type="button" disabled={m.isPending || f.estado === "visible"} onClick={() => m.mutate({ id: f.id_foto, accion: "aprobar" })} className="btn bg-emerald-50 py-2 text-xs text-emerald-800 hover:bg-emerald-100 disabled:opacity-40">Aprobar</button>
              <button type="button" disabled={m.isPending || f.estado === "retirada"} onClick={() => m.mutate({ id: f.id_foto, accion: "retirar" })} className="btn bg-rose-50 py-2 text-xs text-rose-800 hover:bg-rose-100 disabled:opacity-40">Retirar</button>
            </div>
          </Tarjeta>
        ))}
      </div>
    </div>
  );
}
