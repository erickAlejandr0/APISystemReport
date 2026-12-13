import { describe, expect, it } from "vitest";
import { contarPorProvincia, filtrar } from "./filtros";
import type { ReporteFeature } from "./types";

const AHORA = Date.parse("2026-12-12T12:00:00Z");
const f = (id: number, categoria: string, provincia: string | null, haceMs: number, extra: object = {}): ReporteFeature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [-79.5, 9] },
  properties: {
    id_reporte: id, id_incidente: 1, incidente: "x", categoria, provincia,
    creado_en: new Date(AHORA - haceMs).toISOString(), actualizado_en: "", expira_en: "", estado: "activo",
    votos_sigue: 0, votos_resuelto: 0, confianza: 20, color: "#000", ...extra,
  },
});

const datos = [
  f(1, "Vial", "Panamá", 10 * 60_000),
  f(2, "Vial", "Colón", 5 * 3_600_000),
  f(3, "Agua", "Panamá", 3 * 86_400_000),
  f(4, "Agua", null, 30 * 86_400_000),
];

describe("filtrar", () => {
  it("sin filtros devuelve todo", () => expect(filtrar(datos, { categoria: null, tiempo: "todo" }, AHORA)).toHaveLength(4));
  it("por antiguedad", () => {
    expect(filtrar(datos, { categoria: null, tiempo: "1h" }, AHORA).map((x) => x.properties.id_reporte)).toEqual([1]);
    expect(filtrar(datos, { categoria: null, tiempo: "24h" }, AHORA).map((x) => x.properties.id_reporte)).toEqual([1, 2]);
    expect(filtrar(datos, { categoria: null, tiempo: "7d" }, AHORA)).toHaveLength(3);
  });
  it("por categoria y antiguedad combinadas", () => {
    expect(filtrar(datos, { categoria: "Agua", tiempo: "7d" }, AHORA).map((x) => x.properties.id_reporte)).toEqual([3]);
  });
  it("los pendientes propios nunca se ocultan", () => {
    const pend = f(5, "Otra", null, 99 * 86_400_000, { pendiente: true });
    expect(filtrar([pend], { categoria: "Vial", tiempo: "1h" }, AHORA)).toHaveLength(1);
  });
});

describe("contarPorProvincia", () => {
  it("cuenta por nombre e ignora los sin provincia", () => {
    expect(contarPorProvincia(datos)).toEqual({ Panamá: 2, Colón: 1 });
  });
});
