"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { admin } from "@/lib/api";
import type { AdminInstituciones, EstadoEnvio, Institucion } from "@/lib/types";
import { Cargando, ErrorMsg, Tarjeta, Vacio, fecha } from "./comun";

const COLOR_ENVIO: Record<EstadoEnvio, string> = {
  pendiente: "bg-amber-100 text-amber-800", enviado: "bg-emerald-100 text-emerald-800",
  fallido: "bg-rose-100 text-rose-800", cancelado: "bg-slate-200 text-slate-700",
};

type Borrador = { id: number | null; nombre: string; canal: "webhook" | "correo"; destino: string; secreto: string; activo: boolean };
const vacio: Borrador = { id: null, nombre: "", canal: "webhook", destino: "", secreto: "", activo: true };

export default function Derivaciones() {
  const qc = useQueryClient();
  const datos = useQuery({ queryKey: ["admin", "instituciones"], queryFn: admin.instituciones });
  const [filtro, setFiltro] = useState<EstadoEnvio | "">("");
  const envios = useQuery({ queryKey: ["admin", "envios", filtro], queryFn: () => admin.envios(filtro || undefined), refetchInterval: 20_000 });
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const falla = (e: unknown) => setAviso({ ok: false, texto: e instanceof Error ? e.message : "No se pudo completar la acción." });

  const guardar = useMutation({
    mutationFn: (b: Borrador) =>
      admin.guardarInstitucion(b.id, {
        nombre: b.nombre.trim(), canal: b.canal, destino: b.destino.trim(), activo: b.activo,
        // En edicion, un secreto vacio significa "no cambiar" (null); al crear, sin secreto.
        secreto: b.secreto ? b.secreto : b.id ? null : undefined,
      }),
    onSuccess: () => { setBorrador(null); setAviso({ ok: true, texto: "Institución guardada." }); refrescar(); },
    onError: falla,
  });
  const toggle = useMutation({
    mutationFn: (i: Institucion) => admin.guardarInstitucion(i.id_institucion, { nombre: i.nombre, canal: i.canal, destino: i.destino, activo: !i.activo, secreto: null }),
    onSuccess: refrescar, onError: falla,
  });
  const accion = useMutation({
    mutationFn: (v: { id: number; accion: "reintentar" | "cancelar" }) => admin.accionEnvio(v.id, v.accion),
    onSuccess: refrescar, onError: falla,
  });
  const mant = useMutation({
    mutationFn: admin.mantenimiento,
    onSuccess: (r) => {
      setAviso({ ok: true, texto: `Listo: ${r.expirados} vencidos, ${r.encolados} encolados, ${r.enviados} enviados, ${r.fallidos} con error.` });
      refrescar();
    },
    onError: falla,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-slate-600">
          Cada institución recibe los reportes que cumplen sus reglas (categoría, provincia y confianza mínima). Los envíos se encolan y se
          reintentan solos con espera creciente. El mantenimiento corre cada hora en automático.
        </p>
        <button type="button" disabled={mant.isPending} onClick={() => mant.mutate()} className="btn bg-slate-100 px-4 py-2 text-sm hover:bg-slate-200 disabled:opacity-50">
          {mant.isPending ? "Ejecutando…" : "↻ Ejecutar mantenimiento"}
        </button>
        <button type="button" onClick={() => setBorrador(vacio)} className="btn bg-indigo-600 px-4 py-2 text-sm text-white">+ Institución</button>
      </div>
      {aviso && <p role="status" className={`rounded-xl p-3 text-sm ${aviso.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{aviso.texto}</p>}

      {borrador && (
        <Tarjeta>
          <form onSubmit={(e) => { e.preventDefault(); setAviso(null); guardar.mutate(borrador); }} className="grid gap-3 sm:grid-cols-2">
            <h3 className="font-bold sm:col-span-2">{borrador.id ? "Editar institución" : "Nueva institución"}</h3>
            <label className="text-xs font-medium text-slate-600">Nombre
              <input required minLength={2} maxLength={120} value={borrador.nombre} onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
            <label className="text-xs font-medium text-slate-600">Canal
              <select value={borrador.canal} onChange={(e) => setBorrador({ ...borrador, canal: e.target.value as "webhook" | "correo" })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
                <option value="webhook">Webhook (https)</option><option value="correo">Correo electrónico</option>
              </select></label>
            <label className="text-xs font-medium text-slate-600 sm:col-span-2">{borrador.canal === "webhook" ? "URL del webhook" : "Correo de destino"}
              <input required type={borrador.canal === "webhook" ? "url" : "email"} maxLength={500} value={borrador.destino}
                onChange={(e) => setBorrador({ ...borrador, destino: e.target.value })}
                placeholder={borrador.canal === "webhook" ? "https://api.institucion.gob.pa/reportes" : "reportes@institucion.gob.pa"}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
            {borrador.canal === "webhook" && (
              <label className="text-xs font-medium text-slate-600 sm:col-span-2">Secreto de firma (HMAC-SHA256, opcional)
                <input type="password" autoComplete="new-password" maxLength={200} value={borrador.secreto}
                  onChange={(e) => setBorrador({ ...borrador, secreto: e.target.value })}
                  placeholder={borrador.id ? "Déjalo vacío para no cambiarlo" : "Se envía firmado en X-Reportes-Firma"}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
            )}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={borrador.activo} onChange={(e) => setBorrador({ ...borrador, activo: e.target.checked })} /> Activa</label>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button type="button" onClick={() => setBorrador(null)} className="btn bg-slate-100 px-4 py-2 text-sm">Cancelar</button>
              <button type="submit" disabled={guardar.isPending} className="btn bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">Guardar</button>
            </div>
          </form>
        </Tarjeta>
      )}

      <section aria-label="Instituciones" className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Instituciones y reglas</h2>
        {datos.isLoading && <Cargando />}
        {datos.isError && <ErrorMsg error={datos.error} />}
        {datos.data?.instituciones.length === 0 && <Vacio texto="Aún no hay instituciones. Crea una y define a qué reportes se deriva." />}
        {datos.data?.instituciones.map((i) => (
          <InstitucionCard key={i.id_institucion} i={i} cat={datos.data} refrescar={refrescar} falla={falla}
            onEditar={() => setBorrador({ id: i.id_institucion, nombre: i.nombre, canal: i.canal, destino: i.destino, secreto: "", activo: i.activo })}
            onToggle={() => toggle.mutate(i)} />
        ))}
      </section>

      <section aria-label="Cola de envíos" className="space-y-3">
        <div className="flex items-center gap-3">
          <h2 className="flex-1 text-sm font-bold uppercase tracking-wide text-slate-500">Cola de envíos</h2>
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as EstadoEnvio | "")} aria-label="Filtrar envíos" className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm">
            <option value="">Todos</option><option value="pendiente">Pendientes</option><option value="enviado">Enviados</option>
            <option value="fallido">Fallidos</option><option value="cancelado">Cancelados</option>
          </select>
        </div>
        {envios.isLoading && <Cargando />}
        {envios.isError && <ErrorMsg error={envios.error} />}
        {envios.data?.length === 0 && <Vacio texto="No hay envíos con este filtro." />}
        {envios.data && envios.data.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="p-3">Reporte</th><th className="p-3">Institución</th><th className="p-3">Estado</th><th className="p-3">Intentos</th><th className="p-3">Detalle</th><th className="p-3" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {envios.data.map((e) => (
                  <tr key={e.id_envio}>
                    <td className="p-3"><a href={`/r/${e.id_reporte}`} target="_blank" rel="noreferrer" className="font-semibold text-indigo-600 hover:underline">#{e.id_reporte}</a> <span className="text-xs text-slate-500">{e.incidente}</span></td>
                    <td className="p-3">{e.institucion} <span className="text-xs text-slate-400">({e.canal})</span></td>
                    <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${COLOR_ENVIO[e.estado]}`}>{e.estado}</span></td>
                    <td className="p-3 tabular-nums">{e.intentos}</td>
                    <td className="p-3 text-xs text-slate-500">
                      {e.estado === "enviado" && e.enviado_en && `Enviado ${fecha(e.enviado_en)}`}
                      {e.estado === "pendiente" && `Próximo intento ${fecha(e.proximo_intento)}${e.ultimo_error ? ` · ${e.ultimo_error}` : ""}`}
                      {(e.estado === "fallido" || e.estado === "cancelado") && (e.ultimo_error ?? "")}
                    </td>
                    <td className="space-x-1 p-3 text-right">
                      {e.estado !== "enviado" && e.estado !== "pendiente" && (
                        <button type="button" disabled={accion.isPending} onClick={() => accion.mutate({ id: e.id_envio, accion: "reintentar" })} className="btn bg-indigo-50 px-3 py-1.5 text-xs text-indigo-800 hover:bg-indigo-100">Reintentar</button>
                      )}
                      {e.estado === "pendiente" && (
                        <button type="button" disabled={accion.isPending} onClick={() => accion.mutate({ id: e.id_envio, accion: "cancelar" })} className="btn bg-rose-50 px-3 py-1.5 text-xs text-rose-800 hover:bg-rose-100">Cancelar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function InstitucionCard({ i, cat, refrescar, falla, onEditar, onToggle }: {
  i: Institucion; cat: AdminInstituciones; refrescar: () => void; falla: (e: unknown) => void; onEditar: () => void; onToggle: () => void;
}) {
  const [c, setC] = useState("");
  const [p, setP] = useState("");
  const [conf, setConf] = useState(0);
  const crear = useMutation({
    mutationFn: () => admin.guardarRegla(i.id_institucion, null, { id_categoria: c ? Number(c) : null, id_provincia: p ? Number(p) : null, min_confianza: conf, activo: true }),
    onSuccess: () => { setC(""); setP(""); setConf(0); refrescar(); }, onError: falla,
  });
  const borrar = useMutation({ mutationFn: (id: number) => admin.borrarRegla(id), onSuccess: refrescar, onError: falla });

  return (
    <Tarjeta className={i.activo ? "" : "opacity-60"}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold">{i.nombre} {!i.activo && <span className="text-xs font-normal text-slate-500">(inactiva)</span>}</h3>
          <p className="truncate text-xs text-slate-500">{i.canal === "webhook" ? "Webhook" : "Correo"} · {i.destino}{i.tiene_secreto && " · 🔒 firmado"}</p>
          <p className="mt-1 text-xs text-slate-500">{i.pendientes} pendientes · {i.enviados} enviados · <span className={i.fallidos ? "font-semibold text-rose-700" : ""}>{i.fallidos} fallidos</span></p>
        </div>
        <button type="button" onClick={onEditar} className="btn bg-slate-100 px-3 py-1.5 text-xs hover:bg-slate-200">Editar</button>
        <button type="button" onClick={onToggle} className="btn bg-slate-100 px-3 py-1.5 text-xs hover:bg-slate-200">{i.activo ? "Desactivar" : "Activar"}</button>
      </div>
      <ul className="mt-3 space-y-1.5">
        {i.reglas.length === 0 && <li className="text-xs text-amber-700">Sin reglas: no recibe ningún reporte.</li>}
        {i.reglas.map((r) => (
          <li key={r.id_regla} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
            <span className="flex-1">{r.categoria ?? "Todas las categorías"} · {r.provincia ?? "todo el país"} · confianza ≥ {r.min_confianza}</span>
            <button type="button" disabled={borrar.isPending} onClick={() => { if (confirm("¿Borrar esta regla?")) borrar.mutate(r.id_regla); }} aria-label="Borrar regla" className="text-rose-600 hover:underline">Borrar</button>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); crear.mutate(); }} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
        <label className="text-xs text-slate-500">Categoría
          <select value={c} onChange={(e) => setC(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm">
            <option value="">Todas</option>{cat.categorias.map((x) => <option key={x.id_categoria} value={x.id_categoria}>{x.nombre}</option>)}
          </select></label>
        <label className="text-xs text-slate-500">Provincia
          <select value={p} onChange={(e) => setP(e.target.value)} className="mt-0.5 block rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm">
            <option value="">Todo el país</option>{cat.provincias.map((x) => <option key={x.id_provincia} value={x.id_provincia}>{x.nombre}</option>)}
          </select></label>
        <label className="text-xs text-slate-500">Confianza mín.
          <input type="number" min={0} max={100} value={conf} onChange={(e) => setConf(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
            className="mt-0.5 block w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm" /></label>
        <button type="submit" disabled={crear.isPending} className="btn bg-indigo-50 px-3 py-2 text-xs text-indigo-800 hover:bg-indigo-100 disabled:opacity-50">+ Añadir regla</button>
      </form>
    </Tarjeta>
  );
}
