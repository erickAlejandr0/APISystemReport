import type { ReporteFeature } from "./types";

export type Tiempo = "1h" | "24h" | "7d" | "todo";

export const TIEMPOS: { id: Tiempo; etiqueta: string; ms: number }[] = [
  { id: "1h", etiqueta: "1 h", ms: 3_600_000 },
  { id: "24h", etiqueta: "Hoy", ms: 86_400_000 },
  { id: "7d", etiqueta: "7 días", ms: 7 * 86_400_000 },
  { id: "todo", etiqueta: "Todo", ms: Infinity },
];

export type Filtros = { categoria: string | null; tiempo: Tiempo };

/** Aplica los filtros del mapa (categoria y antiguedad). Los reportes propios aun sin confirmar siempre se ven. */
export function filtrar(reportes: ReporteFeature[], { categoria, tiempo }: Filtros, ahora = Date.now()): ReporteFeature[] {
  const limite = TIEMPOS.find((t) => t.id === tiempo)?.ms ?? Infinity;
  return reportes.filter((f) => {
    const p = f.properties;
    if (p.pendiente) return true;
    if (categoria && p.categoria !== categoria) return false;
    return ahora - Date.parse(p.creado_en) <= limite;
  });
}

/** Reportes por nombre de provincia. */
export function contarPorProvincia(reportes: ReporteFeature[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of reportes) {
    const n = f.properties.provincia;
    if (n) out[n] = (out[n] ?? 0) + 1;
  }
  return out;
}
