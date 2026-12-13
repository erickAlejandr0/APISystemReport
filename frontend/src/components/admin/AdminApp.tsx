"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { admin } from "@/lib/api";
import { useSesion } from "@/lib/session";
import AuthCard from "../AuthCard";
import Auditoria from "./Auditoria";
import Derivaciones from "./Derivaciones";
import Fotos from "./Fotos";
import Prediccion from "./Prediccion";
import Reportes from "./Reportes";
import Resumen from "./Resumen";
import Usuarios from "./Usuarios";

type Pestana = "resumen" | "reportes" | "fotos" | "usuarios" | "prediccion" | "derivaciones" | "auditoria";

export default function AdminApp() {
  const { usuario, cargando, logout } = useSesion();
  const [tab, setTab] = useState<Pestana>("resumen");
  const esStaff = usuario?.rol === "moderador" || usuario?.rol === "admin";
  const esAdmin = usuario?.rol === "admin";
  // El resumen alimenta el contador de fotos pendientes de la pestana.
  const resumen = useQuery({ queryKey: ["admin", "resumen"], queryFn: admin.resumen, enabled: esStaff, refetchInterval: 30_000 });

  if (cargando) return <Pantalla><p className="text-sm text-slate-500">Cargando…</p></Pantalla>;
  if (!usuario)
    return (
      <Pantalla>
        <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-5 shadow-lg">
          <h1 className="mb-1 text-lg font-bold">Panel de administración</h1>
          <p className="mb-3 text-sm text-slate-500">Inicia sesión con una cuenta de moderador o administrador.</p>
          <AuthCard onListo={() => undefined} onCerrar={() => { window.location.href = "/"; }} />
        </div>
      </Pantalla>
    );
  if (!esStaff)
    return (
      <Pantalla>
        <div className="max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-lg">
          <p className="text-3xl">🔒</p>
          <h1 className="mt-2 font-bold">Sin acceso</h1>
          <p className="mt-1 text-sm text-slate-500">Tu cuenta no tiene permisos de moderación.</p>
          <a href="/" className="btn mt-4 inline-block bg-indigo-600 px-5 py-2 text-sm text-white">Volver al mapa</a>
        </div>
      </Pantalla>
    );

  const pestanas: { id: Pestana; t: string; n?: number }[] = [
    { id: "resumen", t: "Resumen" },
    { id: "reportes", t: "Reportes", n: resumen.data?.denunciados },
    { id: "fotos", t: "Fotos", n: resumen.data?.fotos_pendientes },
    { id: "usuarios", t: "Usuarios" },
    { id: "prediccion", t: "Predicción" },
    ...(esAdmin ? [{ id: "derivaciones" as const, t: "Derivaciones" }, { id: "auditoria" as const, t: "Auditoría" }] : []),
  ];

  return (
    <div className="h-dvh overflow-auto bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <h1 className="text-base font-bold">🛡️ Administración</h1>
          <nav className="flex flex-1 flex-wrap gap-1" aria-label="Secciones">
            {pestanas.map((p) => (
              <button key={p.id} type="button" onClick={() => setTab(p.id)} aria-current={tab === p.id ? "page" : undefined}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${tab === p.id ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                {p.t}
                {!!p.n && <span className={`ml-1.5 rounded-full px-1.5 text-xs font-bold ${tab === p.id ? "bg-white/25" : "bg-amber-400 text-amber-950"}`}>{p.n}</span>}
              </button>
            ))}
          </nav>
          <span className="text-xs text-slate-500">{usuario.nombre} · {usuario.rol}</span>
          <a href="/" className="text-sm text-indigo-600 hover:underline">← Mapa</a>
          <button type="button" onClick={logout} className="text-sm text-rose-700 hover:underline">Salir</button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4">
        {tab === "resumen" && <Resumen ir={setTab} />}
        {tab === "reportes" && <Reportes />}
        {tab === "fotos" && <Fotos />}
        {tab === "usuarios" && <Usuarios yo={usuario.id_usuario} esAdmin={!!esAdmin} />}
        {tab === "prediccion" && <Prediccion esAdmin={!!esAdmin} />}
        {tab === "derivaciones" && esAdmin && <Derivaciones />}
        {tab === "auditoria" && esAdmin && <Auditoria />}
      </main>
    </div>
  );
}

function Pantalla({ children }: { children: React.ReactNode }) {
  return <main className="grid h-dvh place-items-center overflow-auto bg-slate-50 p-4">{children}</main>;
}
