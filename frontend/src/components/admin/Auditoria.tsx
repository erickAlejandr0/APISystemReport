"use client";

import { useQuery } from "@tanstack/react-query";
import { admin } from "@/lib/api";
import { Cargando, ErrorMsg, Vacio, fecha } from "./comun";

export default function Auditoria() {
  const q = useQuery({ queryKey: ["admin", "auditoria"], queryFn: admin.auditoria });
  if (q.isLoading) return <Cargando />;
  if (q.isError) return <ErrorMsg error={q.error} />;
  if (!q.data?.length) return <Vacio texto="Aún no hay acciones registradas." />;
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="p-3">Fecha</th><th className="p-3">Quién</th><th className="p-3">Acción</th><th className="p-3">Sobre</th><th className="p-3">Detalle</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {q.data.map((a) => (
            <tr key={a.id_auditoria}>
              <td className="whitespace-nowrap p-3 text-xs text-slate-500">{fecha(a.creado_en)}</td>
              <td className="p-3">{a.actor ?? "sistema"}</td>
              <td className="p-3 font-mono text-xs">{a.accion}</td>
              <td className="p-3 text-xs">{a.entidad} #{a.id_entidad}</td>
              <td className="max-w-xs break-words p-3 font-mono text-[11px] text-slate-500">{JSON.stringify(a.detalle)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
