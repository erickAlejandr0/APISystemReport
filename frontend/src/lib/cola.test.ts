import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { VIDA_MAX_MS, esperaMs, esReintentable, featureDe, idTemporal, vencido, type Pendiente } from "./cola";

const base: Pendiente = {
  clave: "abc-123", id_usuario: 1, lon: -79.5, lat: 8.98, id_incidente: 3, incidente: "Bache", categoria: "Infraestructura vial",
  provincia: "Panamá", descripcion: "hueco", fotos: [], creado_en: Date.parse("2026-12-12T12:00:00Z"), intentos: 0, proximo: 0,
};

describe("esReintentable", () => {
  it("sin red, 429 y 5xx se reintentan", () => {
    for (const s of [0, 429, 500, 502, 503]) expect(esReintentable(new ApiError(s, "x"))).toBe(true);
  });
  it("los 4xx definitivos no se reintentan", () => {
    for (const s of [400, 401, 403, 404, 409, 422]) expect(esReintentable(new ApiError(s, "x"))).toBe(false);
  });
  it("un error que no es de la API no se reintenta", () => expect(esReintentable(new Error("x"))).toBe(false));
});

describe("esperaMs", () => {
  it("crece al doble y se detiene en 10 min", () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(esperaMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
  });
  it("nunca es menor a la base", () => expect(esperaMs(0)).toBe(30_000));
});

describe("vencido", () => {
  it("vence pasadas 24 horas", () => {
    expect(vencido(base, base.creado_en + VIDA_MAX_MS)).toBe(false);
    expect(vencido(base, base.creado_en + VIDA_MAX_MS + 1)).toBe(true);
  });
});

describe("featureDe", () => {
  const f = featureDe(base);
  it("usa un id temporal derivado de la clave (estable entre recargas)", () => {
    expect(idTemporal(base)).toBe("tmp-abc-123");
    expect(f.properties.id_reporte).toBe("tmp-abc-123");
  });
  it("queda marcado como pendiente y con los datos del reporte", () => {
    expect(f.properties.pendiente).toBe(true);
    expect(f.geometry.coordinates).toEqual([-79.5, 8.98]);
    expect(f.properties).toMatchObject({ incidente: "Bache", categoria: "Infraestructura vial", provincia: "Panamá", descripcion: "hueco" });
  });
});
