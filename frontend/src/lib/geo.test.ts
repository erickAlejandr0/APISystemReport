import { describe, expect, it } from "vitest";
import { provinciaDePunto, cajaDe } from "./geo";
import type { ProvinciaFeature } from "./types";

const cuadro = (codigo: string, x: number): ProvinciaFeature => ({
  type: "Feature",
  properties: { codigo, nombre: codigo },
  geometry: {
    type: "Polygon",
    coordinates: [
      [[x, 0], [x + 10, 0], [x + 10, 10], [x, 10], [x, 0]],
      [[x + 4, 4], [x + 6, 4], [x + 6, 6], [x + 4, 6], [x + 4, 4]], // agujero
    ],
  },
});

describe("geo", () => {
  const fs = [cuadro("A", 0), cuadro("B", 20)];
  it("encuentra la provincia que contiene el punto", () => {
    expect(provinciaDePunto(2, 2, fs)?.properties.codigo).toBe("A");
    expect(provinciaDePunto(22, 2, fs)?.properties.codigo).toBe("B");
  });
  it("devuelve null fuera de todas o dentro de un agujero", () => {
    expect(provinciaDePunto(15, 5, fs)).toBeNull();
    expect(provinciaDePunto(5, 5, fs)).toBeNull();
  });
  it("calcula la caja", () => {
    expect(cajaDe(fs[1])).toEqual([20, 0, 30, 10]);
  });
});
