"use client";

import { useQuery } from "@tanstack/react-query";
import { admin } from "@/lib/api";
import { colorDe } from "@/lib/geo";
import { Cargando, ErrorMsg, Tarjeta } from "./comun";

export default function Resumen({ ir }: { ir: (t: "reportes" | "fotos" | "usuarios") => void }) {
  const q = useQuery({ queryKey: ["admin", "resumen"], queryFn: admin.resumen, refetchInterval: 30_000 });
  if (q.isLoading) return <Cargando />;
  if (q.isError || !q.data) return <ErrorMsg error={q.error} />;
  const r = q.data;
  const maxProv = Math.max(1, ...r.por_provincia.map((p) => p.n));
  const maxCat = Math.max(1, ...r.por_categoria.map((c) => c.n));

  const kpis = [
    { t: "Reportes vigentes", v: r.vigentes, sub: `${r.ultimas_24h} en las últimas 24 h`, a: () => ir("reportes") },
    { t: "Denunciados", v: r.denunciados, sub: "esperan revisión", alerta: r.denunciados > 0, a: () => ir("reportes") },
    { t: "Fotos por revisar", v: r.fotos_pendientes, sub: "cola de moderación", alerta: r.fotos_pendientes > 0, a: () => ir("fotos") },
    { t: "Usuarios", v: r.usuarios, sub: `${r.baneados} baneados`, a: () => ir("usuarios") },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <button key={k.t} type="button" onClick={k.a} className="text-left">
            <Tarjeta className={`transition hover:border-indigo-400 ${k.alerta ? "border-amber-300 bg-amber-50" : ""}`}>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k.t}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{k.v}</p>
              <p className="text-xs text-slate-500">{k.sub}</p>
            </Tarjeta>
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Tarjeta>
          <h3 className="text-sm font-bold">Vigentes por provincia</h3>
          <ul className="mt-3 space-y-2">
            {r.por_provincia.length === 0 && <li className="text-sm text-slate-500">Sin reportes vigentes.</li>}
            {r.por_provincia.map((p) => (
              <li key={p.provincia} className="text-sm">
                <div className="flex justify-between"><span>{p.provincia}</span><span className="tabular-nums text-slate-600">{p.n}</span></div>
                <div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${(p.n / maxProv) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </Tarjeta>
        <Tarjeta>
          <h3 className="text-sm font-bold">Vigentes por categoría</h3>
          <ul className="mt-3 space-y-2">
            {r.por_categoria.length === 0 && <li className="text-sm text-slate-500">Sin reportes vigentes.</li>}
            {r.por_categoria.map((c) => (
              <li key={c.categoria} className="text-sm">
                <div className="flex justify-between"><span>{c.categoria}</span><span className="tabular-nums text-slate-600">{c.n}</span></div>
                <div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${(c.n / maxCat) * 100}%`, background: colorDe(c.categoria) }} /></div>
              </li>
            ))}
          </ul>
        </Tarjeta>
      </div>
      <p className="text-xs text-slate-400">{r.resueltos} resueltos · {r.rechazados} rechazados en total. La predicción de zonas de riesgo llega en una fase posterior.</p>
    </div>
  );
}
