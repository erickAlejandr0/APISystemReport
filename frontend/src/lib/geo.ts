import type { Position } from "geojson";
import type { ProvinciaFeature } from "./types";

function enAnillo(x: number, y: number, anillo: Position[]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function enPoligono(x: number, y: number, rings: Position[][]): boolean {
  if (!enAnillo(x, y, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (enAnillo(x, y, rings[k])) return false; // agujero
  return true;
}

/** Provincia que contiene (lon, lat), o null. Se calcula en el navegador: la ubicacion no se envia a ningun servidor. */
export function provinciaDePunto(lon: number, lat: number, provincias: ProvinciaFeature[]): ProvinciaFeature | null {
  for (const f of provincias) {
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    if (polys.some((p) => enPoligono(lon, lat, p))) return f;
  }
  return null;
}

export type Caja = [number, number, number, number]; // oeste, sur, este, norte

export function cajaDe(f: ProvinciaFeature): Caja {
  let w = 180, s = 90, e = -180, n = -90;
  const g = f.geometry;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  for (const p of polys) for (const [x, y] of p[0]) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

export function centroDeCaja([w, s, e, n]: Caja): [number, number] {
  return [(w + e) / 2, (s + n) / 2];
}

/** Color estable por nombre de categoria. */
export function colorDe(nombre: string): string {
  let h = 0;
  for (const c of nombre) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 80% 52%)`;
}
