"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { ReporteFeature, ReporteProps } from "./types";

export type GeoEstado = "pidiendo" | "ok" | "denegado" | "no-disponible";

/** Pide la ubicacion real una vez al montar; la app sigue funcionando si se niega. */
export function useUbicacion() {
  const [estado, setEstado] = useState<GeoEstado>("pidiendo");
  const [coords, setCoords] = useState<{ lon: number; lat: number } | null>(null);

  const pedir = useCallback(() => {
    if (!("geolocation" in navigator)) return setEstado("no-disponible");
    setEstado("pidiendo");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setCoords({ lon: p.coords.longitude, lat: p.coords.latitude });
        setEstado("ok");
      },
      (e) => setEstado(e.code === e.PERMISSION_DENIED ? "denegado" : "no-disponible"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);

  useEffect(pedir, [pedir]);
  return { estado, coords, pedir };
}

const INTERVALO_MS = 15_000;

/** Un reporte se muestra en el mapa solo si sigue vigente (los optimistas, con id de texto, siempre). */
export function esVigente(p: ReporteProps): boolean {
  if (typeof p.id_reporte === "string") return true;
  return (p.estado === "activo" || p.estado === "en_revision") && Date.parse(p.expira_en) > Date.now();
}

/**
 * Reportes en vivo: carga inicial + sondeo incremental (?since=) solo con la pestana visible.
 * Los reportes propios se muestran al instante (optimista) y se reemplazan al confirmarse.
 */
export function useReportesEnVivo() {
  const [mapa, setMapa] = useState<Map<string, ReporteFeature>>(new Map());
  const [error, setError] = useState(false);
  const ultimo = useRef<string | undefined>(undefined);

  const fusionar = useCallback((nuevos: ReporteFeature[]) => {
    if (!nuevos.length) return;
    setMapa((prev) => {
      const sig = new Map(prev);
      // Los que dejaron de estar vigentes (resueltos, vencidos, rechazados) se retiran del mapa.
      for (const f of nuevos) {
        if (esVigente(f.properties)) sig.set(String(f.properties.id_reporte), f);
        else sig.delete(String(f.properties.id_reporte));
      }
      return sig;
    });
    for (const f of nuevos) {
      const t = f.properties.actualizado_en;
      if (t && typeof f.properties.id_reporte === "number" && (!ultimo.current || t > ultimo.current)) ultimo.current = t;
    }
  }, []);

  useEffect(() => {
    let vivo = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctrl = new AbortController();

    const ciclo = async () => {
      if (document.visibilityState === "visible") {
        try {
          // Un segundo de holgura: el servidor usa ">" y asi no se pierden reportes con la misma marca.
          const since = ultimo.current ? new Date(Date.parse(ultimo.current) - 1000).toISOString() : undefined;
          const nuevos = await api.reportes(since, ctrl.signal);
          if (vivo) {
            fusionar(nuevos);
            setError(false);
          }
        } catch {
          if (vivo && !ctrl.signal.aborted) setError(true);
        }
      }
      if (vivo) timer = setTimeout(ciclo, INTERVALO_MS);
    };
    ciclo();

    const alVolver = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        ciclo();
      }
    };
    document.addEventListener("visibilitychange", alVolver);
    // Retira los que vencen por tiempo aunque el servidor no avise (no generan un "cambio").
    const poda = setInterval(() => {
      setMapa((prev) => {
        const sig = new Map([...prev].filter(([, f]) => esVigente(f.properties)));
        return sig.size === prev.size ? prev : sig;
      });
    }, 30_000);
    return () => {
      clearInterval(poda);
      vivo = false;
      ctrl.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [fusionar]);

  const agregarOptimista = useCallback((f: ReporteFeature) => fusionar([f]), [fusionar]);
  const quitar = useCallback((id: string) => setMapa((p) => { const s = new Map(p); s.delete(id); return s; }), []);
  const reemplazar = useCallback((idTemp: string, real: ReporteFeature) => {
    setMapa((p) => {
      const s = new Map(p);
      s.delete(idTemp);
      s.set(String(real.properties.id_reporte), real);
      return s;
    });
  }, []);

  const parchar = useCallback((id: string, cambios: Partial<ReporteProps>) => {
    setMapa((p) => {
      const f = p.get(id);
      if (!f) return p;
      return new Map(p).set(id, { ...f, properties: { ...f.properties, ...cambios } });
    });
  }, []);

  const reportes = useMemo(() => Array.from(mapa.values()), [mapa]);

  return { reportes, error, agregarOptimista, quitar, reemplazar, parchar };
}
