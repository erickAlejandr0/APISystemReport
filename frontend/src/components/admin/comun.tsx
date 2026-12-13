"use client";

import type { EstadoReporte } from "@/lib/types";
import { etiquetaEstado } from "../DetalleCard";

export const fecha = (iso: string) =>
  new Date(iso).toLocaleString("es-PA", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function Insignia({ estado, vencido }: { estado: EstadoReporte; vencido?: boolean }) {
  const e = etiquetaEstado(vencido ? "expirado" : estado);
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${e.clase}`}>{e.texto}</span>;
}

export function Tarjeta({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>{children}</div>;
}

export function Vacio({ texto }: { texto: string }) {
  return <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{texto}</p>;
}

export function Cargando() {
  return <div className="h-24 animate-pulse rounded-2xl bg-slate-200" aria-label="Cargando" />;
}

export function ErrorMsg({ error }: { error: unknown }) {
  return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error instanceof Error ? error.message : "Error al cargar."}</p>;
}
