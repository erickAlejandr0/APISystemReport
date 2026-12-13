"use client";

import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { describirClima, obtenerClima } from "@/lib/weather";

export default function WeatherCard({ lugar, lon, lat }: { lugar: string; lon: number; lat: number }) {
  const clave = [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100];
  const { data, isLoading, isError } = useQuery({
    queryKey: ["clima", ...clave],
    queryFn: ({ signal }) => obtenerClima(lon, lat, signal),
    staleTime: 10 * 60_000,
    placeholderData: (prev) => prev, // mantiene lo anterior mientras llega lo nuevo: sin parpadeos
  });
  const info = data ? describirClima(data.codigo, data.esDia) : null;

  return (
    <motion.section layout className="vidrio w-[min(92vw,19rem)] rounded-3xl p-4" aria-label={`Clima en ${lugar}`}>
      <p className="truncate text-xs font-semibold uppercase tracking-wide text-slate-500">{lugar}</p>
      <AnimatePresence mode="wait" initial={false}>
        {isLoading ? (
          <motion.div key="cargando" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-2 h-14 animate-pulse rounded-xl bg-slate-200/70" />
        ) : isError || !data || !info ? (
          <motion.p key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-2 text-sm text-slate-500">
            Clima no disponible
          </motion.p>
        ) : (
          <motion.div key={`${lugar}-${Math.round(data.temperatura)}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
            <div className="mt-1 flex items-center gap-3">
              <span className="text-4xl" aria-hidden>{info.icono}</span>
              <div>
                <p className="text-3xl font-bold leading-none">{Math.round(data.temperatura)}°C</p>
                <p className="text-sm text-slate-600">{info.texto}</p>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-slate-600">
              <div><dt className="font-medium">Sensación</dt><dd>{Math.round(data.sensacion)}°</dd></div>
              <div><dt className="font-medium">Humedad</dt><dd>{data.humedad}%</dd></div>
              <div><dt className="font-medium">Viento</dt><dd>{Math.round(data.viento)} km/h</dd></div>
            </dl>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
