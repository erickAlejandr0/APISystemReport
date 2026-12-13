// Copia las provincias (fuente unica en database/data) a public/ para servirlas como estatico.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const origen = resolve(raiz, "../database/data/provincias.geojson");
const destino = resolve(raiz, "public/data/provincias.geojson");
if (!existsSync(origen)) {
  console.error("No existe " + origen);
  process.exit(1);
}
mkdirSync(dirname(destino), { recursive: true });
copyFileSync(origen, destino);
