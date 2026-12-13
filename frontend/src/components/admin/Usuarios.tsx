"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { admin } from "@/lib/api";
import type { Rol } from "@/lib/types";
import { Cargando, ErrorMsg, Vacio, fecha } from "./comun";

export default function Usuarios({ yo, esAdmin }: { yo: number; esAdmin: boolean }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(texto.trim()), 350); return () => clearTimeout(t); }, [texto]);
  const lista = useQuery({ queryKey: ["admin", "usuarios", q], queryFn: () => admin.usuarios(q || undefined) });
  const m = useMutation({
    mutationFn: (v: { id: number; cambios: { rol?: Rol; baneado?: boolean } }) => admin.editarUsuario(v.id, v.cambios),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo modificar."),
  });

  return (
    <div>
      <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por nombre o correo…" aria-label="Buscar usuarios"
        className="w-full max-w-md rounded-full border border-slate-200 bg-white px-4 py-2 text-sm" />
      {error && <p className="mt-2 text-sm text-rose-600" role="alert">{error}</p>}
      <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        {lista.isLoading && <Cargando />}
        {lista.isError && <ErrorMsg error={lista.error} />}
        {lista.data?.length === 0 && <Vacio texto="Sin resultados." />}
        {lista.data && lista.data.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="p-3">Usuario</th><th className="p-3">Rol</th><th className="p-3">Pts</th><th className="p-3">Reportes</th><th className="p-3">Alta</th><th className="p-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lista.data.map((u) => {
                const esYo = u.id_usuario === yo;
                const puedeBan = !esYo && (esAdmin || u.rol === "ciudadano");
                return (
                  <tr key={u.id_usuario} className={u.baneado ? "bg-rose-50/60" : ""}>
                    <td className="p-3"><p className="font-semibold">{u.nombre} {u.apellido}{esYo ? " (tú)" : ""}</p><p className="text-xs text-slate-500">{u.correo}</p></td>
                    <td className="p-3">
                      {esAdmin && !esYo ? (
                        <select value={u.rol} aria-label={`Rol de ${u.nombre}`} disabled={m.isPending}
                          onChange={(e) => { if (confirm(`¿Cambiar a ${u.nombre} a «${e.target.value}»?`)) m.mutate({ id: u.id_usuario, cambios: { rol: e.target.value as Rol } }); }}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm">
                          <option value="ciudadano">ciudadano</option><option value="moderador">moderador</option><option value="admin">admin</option>
                        </select>
                      ) : u.rol}
                    </td>
                    <td className="p-3 tabular-nums">{u.reputacion}</td>
                    <td className="p-3 text-xs tabular-nums">{u.n_reportes} <span className="text-slate-400">({u.n_rechazados} rech. · {u.n_denuncias_recibidas} denun.)</span></td>
                    <td className="p-3 text-xs text-slate-500">{fecha(u.creado_en)}</td>
                    <td className="p-3 text-right">
                      {puedeBan && (
                        <button type="button" disabled={m.isPending}
                          onClick={() => { if (u.baneado || confirm(`¿Banear a ${u.nombre}? No podrá iniciar sesión ni reportar.`)) m.mutate({ id: u.id_usuario, cambios: { baneado: !u.baneado } }); }}
                          className={`btn px-3 py-1.5 text-xs ${u.baneado ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100" : "bg-rose-50 text-rose-800 hover:bg-rose-100"}`}>
                          {u.baneado ? "Desbanear" : "Banear"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
