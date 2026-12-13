import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { API_URL } from "@/lib/api";
import type { EstadoReporte, ReporteDetalle } from "@/lib/types";

// Pagina publica y compartible de un reporte. Se renderiza en el servidor (vista previa al compartir)
// y se refresca como maximo cada minuto.
export const revalidate = 60;

const ESTADO: Record<EstadoReporte, { texto: string; clase: string }> = {
  activo: { texto: "Activo", clase: "bg-emerald-100 text-emerald-800" },
  en_revision: { texto: "En revisión", clase: "bg-amber-100 text-amber-800" },
  resuelto: { texto: "Resuelto", clase: "bg-slate-200 text-slate-700" },
  expirado: { texto: "Vencido", clase: "bg-slate-200 text-slate-700" },
  rechazado: { texto: "Rechazado", clase: "bg-rose-100 text-rose-800" },
};
const HITO: Record<EstadoReporte, string> = {
  activo: "Reportado", en_revision: "En revisión", resuelto: "Marcado como resuelto", expirado: "Venció", rechazado: "Rechazado",
};
const ORIGEN = { autor: "por quien lo reportó", comunidad: "por la comunidad", moderador: "por un moderador", sistema: "automático" } as const;

async function cargar(id: string): Promise<ReporteDetalle | null> {
  if (!/^\d{1,9}$/.test(id)) return null;
  try {
    const r = await fetch(`${API_URL}/reportes/${id}`, { next: { revalidate: 60 } });
    return r.ok ? ((await r.json()) as ReporteDetalle) : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const d = await cargar((await params).id);
  if (!d) return { title: "Reporte no disponible · Reportes Panamá", robots: { index: false } };
  const titulo = `${d.incidente}${d.provincia ? ` · ${d.provincia}` : ""} · Reportes Panamá`;
  const descripcion = d.descripcion ?? `${d.categoria}: reporte ciudadano #${d.id_reporte}.`;
  return { title: titulo, description: descripcion, openGraph: { title: titulo, description: descripcion, type: "article", locale: "es_PA" } };
}

const fecha = (iso: string) => new Date(iso).toLocaleString("es-PA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Panama" });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const d = await cargar((await params).id);
  if (!d) notFound();
  const e = ESTADO[d.estado];
  const osm = `https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lon}#map=17/${d.lat}/${d.lon}`;

  return (
    <div className="h-dvh overflow-auto bg-slate-50">
      <main className="mx-auto max-w-xl p-4 sm:py-10">
        <a href="/" className="text-sm text-indigo-600 hover:underline">← Reportes Panamá</a>
        <article className="mt-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-lg">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${e.clase}`}>{e.texto}</span>
            <span className="text-xs text-slate-500">Reporte #{d.id_reporte} · {d.categoria}</span>
          </div>
          <h1 className="mt-2 text-2xl font-bold">{d.incidente}</h1>
          <p className="text-sm text-slate-500">{d.provincia ?? "Panamá"} · {fecha(d.creado_en)}</p>
          {d.descripcion && <p className="mt-3 whitespace-pre-line text-slate-800">{d.descripcion}</p>}

          {d.derivado_a.length > 0 && (
            <p className="mt-4 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-900">
              📨 Notificado a <strong>{d.derivado_a.join(", ")}</strong>
            </p>
          )}

          {d.fotos.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {d.fotos.map((f) => (
                // eslint-disable-next-line @next/next/no-img-element
                <a key={f.id_foto} href={f.url} target="_blank" rel="noreferrer">
                  <img src={f.url} alt={`Foto del reporte ${d.id_reporte}`} loading="lazy" className="aspect-square w-full rounded-xl object-cover" />
                </a>
              ))}
            </div>
          )}

          <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl bg-slate-50 p-2"><dt className="text-slate-500">Sigue ahí</dt><dd className="text-lg font-bold">{d.votos_sigue}</dd></div>
            <div className="rounded-xl bg-slate-50 p-2"><dt className="text-slate-500">Ya resuelto</dt><dd className="text-lg font-bold">{d.votos_resuelto}</dd></div>
            <div className="rounded-xl bg-slate-50 p-2"><dt className="text-slate-500">Confianza</dt><dd className="text-lg font-bold">{d.confianza}%</dd></div>
          </dl>

          {d.historial.length > 0 && (
            <ol className="mt-4 space-y-2 border-l-2 border-slate-200 pl-3" aria-label="Historial del reporte">
              {[...d.historial].reverse().map((h, i) => (
                <li key={i} className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">{HITO[h.estado]}</span> {ORIGEN[h.origen]} · {fecha(h.creado_en)}
                </li>
              ))}
            </ol>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <a href="/" className="btn bg-indigo-600 px-4 py-2 text-sm text-white">Ver el mapa y votar</a>
            <a href={osm} target="_blank" rel="noreferrer" className="btn bg-slate-100 px-4 py-2 text-sm hover:bg-slate-200">Abrir ubicación ↗</a>
          </div>
        </article>
      </main>
    </div>
  );
}
