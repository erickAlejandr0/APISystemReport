import { describe, expect, it } from "vitest";
import { escalar } from "./imagen";

describe("escalar", () => {
  it("no amplia imagenes pequenas", () => expect(escalar(800, 600)).toEqual({ ancho: 800, alto: 600 }));
  it("reduce el lado mayor a 1600 conservando la proporcion", () => expect(escalar(4000, 3000)).toEqual({ ancho: 1600, alto: 1200 }));
  it("funciona en vertical", () => expect(escalar(3000, 4000)).toEqual({ ancho: 1200, alto: 1600 }));
  it("nunca devuelve 0", () => expect(escalar(10000, 1).alto).toBe(1));
});
