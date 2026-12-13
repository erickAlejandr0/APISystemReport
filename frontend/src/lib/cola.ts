/**
 * Cola de reportes sin conexion (IndexedDB). Solo vive en la pagina: no hay service worker ni PWA.
 * Si el envio falla por red (o 5xx / 429), el reporte se guarda aqui con su clave de idempotencia y se
 * reenvia solo; como el servidor ya respeta esa clave, un reenvio nunca crea un duplicado.
 */
import { ApiError } from "./api";
import { colorDe } from "./geo";
import type { ReporteFeature } from "./types";

export type Pendiente = {
  clave: string;                 // UUID = clave de idempotencia (llave de la tabla)
  id_usuario: number;            // la cola es por cuenta: otra cuenta en el mismo equipo no la envia
  lon: number;
  lat: number;
  id_incidente: number;
  incidente: string;
  categoria: string;
  provincia: string | null;
  descripcion?: string;
  fotos: Blob[];
  creado_en: number;
  intentos: number;
  proximo: number;               // no reintentar antes de este instante (ms)
};

export const MAX_COLA = 10;
export const VIDA_MAX_MS = 24 * 3_600_000;   // un reporte de hace mas de un dia ya no describe lo que pasa
const ESPERA_BASE_MS = 30_000;
const ESPERA_MAX_MS = 10 * 60_000;

/** Fallos que pueden arreglarse solos: sin red, servidor caido o limite de uso. El resto (4xx) no se reintenta. */
export function esReintentable(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 0 || e.status === 429 || e.status >= 500);
}

/** Espera antes del intento n (1, 2, 3...): 30 s, 1 min, 2 min... hasta 10 min. */
export function esperaMs(intentos: number): number {
  return Math.min(ESPERA_BASE_MS * 2 ** Math.max(intentos - 1, 0), ESPERA_MAX_MS);
}

export const vencido = (p: Pendiente, ahora = Date.now()) => ahora - p.creado_en > VIDA_MAX_MS;

export const idTemporal = (p: Pendiente) => `tmp-${p.clave}`;

/** El reporte tal como se muestra en el mapa mientras no llega al servidor. */
export function featureDe(p: Pendiente): ReporteFeature {
  const iso = new Date(p.creado_en).toISOString();
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    properties: {
      id_reporte: idTemporal(p), id_incidente: p.id_incidente, incidente: p.incidente, categoria: p.categoria,
      provincia: p.provincia, creado_en: iso, descripcion: p.descripcion || undefined,
      actualizado_en: iso, expira_en: new Date(p.creado_en + 86_400_000).toISOString(),
      estado: "activo", votos_sigue: 0, votos_resuelto: 0, confianza: 20,
      color: colorDe(p.categoria), pendiente: true,
    },
  };
}

// --- IndexedDB (promesas minimas, sin dependencias) -------------------------------------------

const DB = "reportes-offline";
const STORE = "pendientes";
let abierta: Promise<IDBDatabase> | null = null;

export const disponible = () => typeof indexedDB !== "undefined";

function abrir(): Promise<IDBDatabase> {
  abierta ??= new Promise((ok, mal) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "clave" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { abierta = null; mal(r.error); };
  });
  return abierta;
}

async function operar<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  return new Promise<T>((ok, mal) => {
    const t = db.transaction(STORE, modo);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}

export async function listar(idUsuario: number): Promise<Pendiente[]> {
  if (!disponible()) return [];
  const todos = await operar("readonly", (s) => s.getAll() as IDBRequest<Pendiente[]>);
  return todos.filter((p) => p.id_usuario === idUsuario).sort((a, b) => a.creado_en - b.creado_en);
}

export async function agregar(p: Pendiente): Promise<void> {
  if (!disponible()) throw new Error("Este navegador no permite guardar reportes sin conexión.");
  if ((await listar(p.id_usuario)).length >= MAX_COLA) throw new Error(`Ya tienes ${MAX_COLA} reportes esperando conexión.`);
  await operar("readwrite", (s) => s.put(p));
}

export const actualizar = (p: Pendiente) => operar("readwrite", (s) => s.put(p)).then(() => undefined);
export const quitar = (clave: string) => operar("readwrite", (s) => s.delete(clave)).then(() => undefined);
