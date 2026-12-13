"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapGL, { Layer, Marker, Source, type LayerProps, type MapLayerMouseEvent, type MapRef } from "react-map-gl/maplibre";
import type { FeatureCollection } from "geojson";
import { ApiError, api, prediccion, subirFoto } from "@/lib/api";
import { esperaMs, esReintentable, featureDe, idTemporal, type Pendiente } from "@/lib/cola";
import { contarPorProvincia, filtrar, type Tiempo } from "@/lib/filtros";
import { cajaDe, centroDeCaja, colorDe, provinciaDePunto } from "@/lib/geo";
import { useReportesEnVivo, useUbicacion } from "@/lib/hooks";
import { useColaOffline } from "@/lib/useCola";
import { useSesion } from "@/lib/session";
import type { MiReporte, ProvinciaFeature, ProvinciasFC, ReporteFeature, ResultadoVoto, TipoVoto } from "@/lib/types";
import AuthCard from "./AuthCard";
import DetalleCard from "./DetalleCard";
import FiltrosBar from "./FiltrosBar";
import MisReportesCard from "./MisReportesCard";
import ProvinciaSelector from "./ProvinciaSelector";
import ReportCard, { type Envio } from "./ReportCard";
import Toast, { type Aviso } from "./Toast";
import WeatherCard from "./WeatherCard";

const ESTILO = "https://tiles.openfreemap.org/styles/liberty";
const PANAMA = { longitude: -80.3, latitude: 8.5, zoom: 6.6 };
const CIUDAD_PANAMA = { lon: -79.52, lat: 8.98 };
// Espejo del limite del servidor (5 por 10 min): evita viajes de red inutiles. El servidor es quien manda.
const MAX_VENTANA = 5;
const VENTANA_MS = 10 * 60_000;

const capaRelleno: LayerProps = { id: "prov-fill", type: "fill", paint: { "fill-color": "#4f46e5", "fill-opacity": 0.03 } };
const capaLinea: LayerProps = { id: "prov-line", type: "line", paint: { "line-color": "#4f46e5", "line-opacity": 0.35, "line-width": 1 } };
const capaClusters: LayerProps = {
  id: "clusters", type: "circle", filter: ["has", "point_count"],
  paint: { "circle-color": "#4f46e5", "circle-opacity": 0.85, "circle-stroke-width": 3, "circle-stroke-color": "#fff",
    "circle-radius": ["step", ["get", "point_count"], 16, 10, 22, 50, 28] },
};
const capaConteo: LayerProps = {
  id: "cluster-count", type: "symbol", filter: ["has", "point_count"],
  layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 13 },
  paint: { "text-color": "#fff" },
};
const capaPuntos: LayerProps = {
  id: "puntos", type: "circle", filter: ["!", ["has", "point_count"]],
  paint: { "circle-color": ["get", "color"], "circle-radius": 9, "circle-stroke-width": 3, "circle-stroke-color": "#fff",
    "circle-opacity": ["case", ["boolean", ["get", "pendiente"], false], 0.5, 1] },
};

// Zonas de riesgo (prediccion): de amarillo a rojo segun el indice 0-100.
const capaRiesgo: LayerProps = {
  id: "riesgo-fill", type: "fill",
  paint: {
    "fill-color": ["step", ["get", "riesgo"], "#facc15", 34, "#fb923c", 67, "#dc2626"],
    "fill-opacity": ["step", ["get", "riesgo"], 0.3, 34, 0.4, 67, 0.5],
  },
};

type Panel = null | "auth" | "reporte" | "mios";

export default function MapaApp() {
  const mapRef = useRef<MapRef>(null);
  const { usuario, logout } = useSesion();
  const ubic = useUbicacion();
  const { reportes, error: errorEnVivo, agregarOptimista, quitar, reemplazar, parchar } = useReportesEnVivo();
  const qc = useQueryClient();

  const [provincias, setProvincias] = useState<ProvinciaFeature[]>([]);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [pin, setPin] = useState<{ lon: number; lat: number } | null>(null);
  const [detalle, setDetalle] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [menuUsuario, setMenuUsuario] = useState(false);
  const [filtroCategoria, setFiltroCategoria] = useState<string | null>(null);
  const [filtroTiempo, setFiltroTiempo] = useState<Tiempo>("todo");
  const [verRiesgo, setVerRiesgo] = useState(false);
  const envios = useRef<number[]>([]);
  const autoUbicado = useRef(false);

  const riesgo = useQuery({
    queryKey: ["riesgo", filtroCategoria], queryFn: () => prediccion.riesgo(filtroCategoria),
    enabled: verRiesgo, staleTime: 5 * 60_000,
  });

  const avisar = useCallback((tipo: Aviso["tipo"], texto: string) => setAviso({ tipo, texto, id: Date.now() }), []);

  // Reportes guardados sin conexion: cuando el servidor los confirma se cambian por el real y se suben sus fotos.
  const alEnviado = useCallback(async (p: Pendiente, idReporte: number) => {
    const optimista = featureDe(p);
    qc.invalidateQueries({ queryKey: ["mios"] });
    reemplazar(idTemporal(p), { ...optimista, properties: { ...optimista.properties, id_reporte: idReporte, pendiente: false } });
    if (p.fotos.length === 0) return avisar("ok", "¡Reporte enviado! Gracias por avisar.");
    avisar("info", "Reporte enviado. Subiendo fotos…");
    // En segundo plano: el reporte ya esta en el mapa; una foto fallida no lo afecta.
    const res = await Promise.allSettled(p.fotos.map((f) => subirFoto(idReporte, f)));
    const fallidas = res.filter((x) => x.status === "rejected").length;
    const enRevision = res.some((x) => x.status === "fulfilled" && x.value === "pendiente");
    qc.invalidateQueries({ queryKey: ["detalle"] });
    avisar(fallidas ? "error" : "ok", fallidas
      ? `Reporte enviado, pero ${fallidas === 1 ? "una foto no se pudo subir" : `${fallidas} fotos no se pudieron subir`}.`
      : enRevision ? "¡Reporte enviado! Tus fotos se verán cuando un moderador las revise." : "¡Reporte enviado con fotos!");
  }, [qc, reemplazar, avisar]);

  const cola = useColaOffline({
    idUsuario: usuario?.id_usuario ?? null,
    alRestaurar: (ps) => ps.forEach((p) => agregarOptimista(featureDe(p))),
    alEnviado,
    alDescartado: (p, motivo) => { quitar(idTemporal(p)); if (motivo) avisar("error", motivo); },
  });

  // Provincias: estatico, cacheable, se descarga una sola vez.
  useEffect(() => {
    fetch("/data/provincias.geojson")
      .then((r) => r.json() as Promise<ProvinciasFC>)
      .then((fc) => setProvincias(fc.features))
      .catch(() => avisar("error", "No se pudieron cargar las provincias."));
  }, [avisar]);

  const provUsuario = useMemo(
    () => (ubic.coords ? provinciaDePunto(ubic.coords.lon, ubic.coords.lat, provincias) : null),
    [ubic.coords, provincias],
  );
  const codigoUsuario = provUsuario?.properties.codigo ?? null;

  const irAProvincia = useCallback((f: ProvinciaFeature) => {
    const [w, s, e, n] = cajaDe(f);
    mapRef.current?.fitBounds([[w, s], [e, n]], { padding: { top: 120, bottom: 140, left: 40, right: 40 }, duration: 1400, maxZoom: 10 });
  }, []);

  const elegirProvincia = useCallback((codigo: string | null) => {
    setSeleccion(codigo);
    if (!codigo) return void mapRef.current?.flyTo({ center: [PANAMA.longitude, PANAMA.latitude], zoom: PANAMA.zoom, duration: 1400 });
    const f = provincias.find((p) => p.properties.codigo === codigo);
    if (f) irAProvincia(f);
  }, [provincias, irAProvincia]);

  // Al conocer la ubicacion real: detecta provincia, la selecciona y vuela hasta ahi (una sola vez).
  useEffect(() => {
    if (autoUbicado.current || !ubic.coords || !provincias.length) return;
    autoUbicado.current = true;
    if (provUsuario) {
      setSeleccion(provUsuario.properties.codigo);
      mapRef.current?.flyTo({ center: [ubic.coords.lon, ubic.coords.lat], zoom: 10.5, duration: 1800 });
      avisar("info", `Estás en ${provUsuario.properties.nombre}`);
    } else {
      avisar("info", "Tu ubicación parece estar fuera de Panamá. Elige una provincia en el mapa.");
    }
  }, [ubic.coords, provincias, provUsuario, avisar]);

  // Punto para el clima: provincia seleccionada (o tu posicion si estas en ella).
  const clima = useMemo(() => {
    const sel = provincias.find((p) => p.properties.codigo === seleccion);
    if (sel) {
      if (ubic.coords && sel.properties.codigo === codigoUsuario) return { lugar: sel.properties.nombre, ...ubic.coords };
      const [lon, lat] = centroDeCaja(cajaDe(sel));
      return { lugar: sel.properties.nombre, lon, lat };
    }
    if (ubic.coords && provUsuario) return { lugar: provUsuario.properties.nombre, ...ubic.coords };
    return { lugar: "Ciudad de Panamá", ...CIUDAD_PANAMA };
  }, [provincias, seleccion, ubic.coords, codigoUsuario, provUsuario]);

  const provinciaPin = useMemo(
    () => (pin ? provinciaDePunto(pin.lon, pin.lat, provincias)?.properties.nombre ?? null : null),
    [pin, provincias],
  );

  const visibles = useMemo(
    () => filtrar(reportes, { categoria: filtroCategoria, tiempo: filtroTiempo }),
    [reportes, filtroCategoria, filtroTiempo],
  );
  const conteos = useMemo(() => contarPorProvincia(visibles), [visibles]);
  const fc = useMemo<FeatureCollection>(() => ({ type: "FeatureCollection", features: visibles }), [visibles]);
  const provFC = useMemo<ProvinciasFC>(() => ({ type: "FeatureCollection", features: provincias }), [provincias]);
  const filtroSel = useMemo(() => ["==", ["get", "codigo"], seleccion ?? ""] as never, [seleccion]);
  const filtroHover = useMemo(() => ["==", ["get", "codigo"], hover ?? ""] as never, [hover]);
  const sel = reportes.find((r) => String(r.properties.id_reporte) === detalle) ?? null;

  function abrirReporte() {
    setDetalle(null);
    if (ubic.coords && provUsuario) setPin(ubic.coords);
    setPanel(usuario ? "reporte" : "auth");
  }
  function cerrarPanel() { setPanel(null); setPin(null); }

  function alClick(e: MapLayerMouseEvent) {
    const fs = e.features ?? [];
    const cluster = fs.find((f) => f.layer.id === "clusters");
    if (cluster) {
      const src = mapRef.current?.getSource("reportes") as unknown as { getClusterExpansionZoom(id: number): Promise<number> } | undefined;
      src?.getClusterExpansionZoom(cluster.properties.cluster_id).then((zoom) =>
        mapRef.current?.easeTo({ center: e.lngLat, zoom: zoom + 0.5, duration: 600 }));
      return;
    }
    const punto = fs.find((f) => f.layer.id === "puntos");
    if (punto) { setDetalle(String(punto.properties.id_reporte)); setPanel(null); setPin(null); return; }

    if (panel === "reporte") {
      const { lng, lat } = e.lngLat;
      if (provinciaDePunto(lng, lat, provincias)) setPin({ lon: lng, lat });
      else avisar("error", "Solo se pueden reportar lugares dentro de Panamá.");
      return;
    }
    setDetalle(null);
    const prov = fs.find((f) => f.layer.id === "prov-fill");
    if (prov) elegirProvincia(prov.properties.codigo);
  }

  function alVotar(id: number, res: ResultadoVoto, tipo: TipoVoto) {
    if (res.estado === "resuelto") {
      quitar(String(id));
      setDetalle(null);
      avisar("ok", "Reporte cerrado. ¡Gracias por avisar!");
    } else {
      parchar(String(id), { votos_sigue: res.votos_sigue, votos_resuelto: res.votos_resuelto });
      avisar("ok", tipo === "sigue" ? "Gracias por confirmar." : "Gracias. Si más vecinos lo confirman, se cerrará.");
    }
  }

  function verMio(m: MiReporte) {
    setPanel(null);
    setDetalle(String(m.id_reporte));
    mapRef.current?.flyTo({ center: [m.lon, m.lat], zoom: 14, duration: 1200 });
  }

  async function enviar({ incidente, categoria, descripcion, fotos }: Envio) {
    if (!pin || enviando) return;
    const ahora = Date.now();
    envios.current = envios.current.filter((t) => ahora - t < VENTANA_MS);
    if (envios.current.length >= MAX_VENTANA) return avisar("error", "Has enviado muchos reportes. Intenta de nuevo en unos minutos.");

    const reg: Pendiente = {
      clave: crypto.randomUUID(), // un reintento del mismo envio (incluido el de la cola) no crea un duplicado
      id_usuario: usuario?.id_usuario ?? 0, lon: pin.lon, lat: pin.lat, id_incidente: incidente.id_incidente,
      incidente: incidente.nombre, categoria: categoria.nombre, provincia: provinciaPin, descripcion: descripcion || undefined,
      fotos, creado_en: ahora, intentos: 0, proximo: 0,
    };
    const idTemp = idTemporal(reg);
    setEnviando(true);
    agregarOptimista(featureDe(reg)); // aparece al instante
    mapRef.current?.flyTo({ center: [pin.lon, pin.lat], zoom: Math.max(mapRef.current.getZoom(), 13), duration: 900 });
    cerrarPanel();
    try {
      const r = await api.crearReporte({
        lon: pin.lon, lat: pin.lat, id_incidente: incidente.id_incidente, descripcion: descripcion || undefined, clave: reg.clave,
      });
      envios.current.push(ahora);
      await alEnviado(reg, r.id_reporte);
    } catch (err) {
      if (esReintentable(err)) {
        // Sin red (o servidor caido): se guarda y se envia solo al volver la senal.
        try {
          await cola.registrar({ ...reg, intentos: 1, proximo: Date.now() + esperaMs(1) });
          avisar("info", "Sin conexión: tu reporte quedó guardado y se enviará solo cuando vuelva la señal.");
          return;
        } catch (e) {
          quitar(idTemp);
          return avisar("error", e instanceof Error ? e.message : "No se pudo guardar el reporte.");
        }
      }
      quitar(idTemp); // revierte
      avisar("error", err instanceof ApiError ? err.message : "No se pudo enviar el reporte.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="relative h-dvh w-screen">
      <MapGL
        ref={mapRef}
        initialViewState={PANAMA}
        mapStyle={ESTILO}
        minZoom={5}
        maxBounds={[-86, 5.5, -74, 11.5] as unknown as undefined}
        interactiveLayerIds={["prov-fill", "clusters", "puntos"]}
        cursor={panel === "reporte" ? "crosshair" : hover ? "pointer" : "grab"}
        onClick={alClick}
        onMouseMove={(e) => setHover(e.features?.find((f) => f.layer.id === "prov-fill")?.properties.codigo ?? null)}
        onMouseLeave={() => setHover(null)}
        attributionControl={{ compact: true }}
      >
        {verRiesgo && riesgo.data && (
          <Source id="riesgo" type="geojson" data={riesgo.data as unknown as FeatureCollection}>
            <Layer {...capaRiesgo} />
          </Source>
        )}

        <Source id="provincias" type="geojson" data={provFC}>
          <Layer {...capaRelleno} />
          <Layer id="prov-hover" type="fill" filter={filtroHover} paint={{ "fill-color": "#4f46e5", "fill-opacity": 0.12 }} />
          <Layer id="prov-sel-fill" type="fill" filter={filtroSel} paint={{ "fill-color": "#4f46e5", "fill-opacity": 0.14 }} />
          <Layer {...capaLinea} />
          <Layer id="prov-sel-line" type="line" filter={filtroSel} paint={{ "line-color": "#4f46e5", "line-width": 3, "line-opacity": 0.95 }} layout={{ "line-join": "round" }} />
        </Source>

        <Source id="reportes" type="geojson" data={fc} cluster clusterRadius={45} clusterMaxZoom={13}>
          <Layer {...capaClusters} />
          <Layer {...capaConteo} />
          <Layer {...capaPuntos} />
        </Source>

        {ubic.coords && (
          <Marker longitude={ubic.coords.lon} latitude={ubic.coords.lat} anchor="center">
            <div className="pulso relative size-4 rounded-full border-[3px] border-white bg-blue-600 shadow-md" title="Tu ubicación" />
          </Marker>
        )}
        {pin && (
          <Marker longitude={pin.lon} latitude={pin.lat} anchor="bottom">
            <motion.div initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} className="text-4xl drop-shadow-lg" aria-label="Lugar del reporte">
              📍
            </motion.div>
          </Marker>
        )}
      </MapGL>

      {/* Barra superior */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-3 p-3 sm:p-4">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <div className="vidrio rounded-full px-4 py-2.5 text-sm font-bold tracking-tight">
            <span aria-hidden>🇵🇦</span> Reportes Panamá
          </div>
          {provincias.length > 0 && (
            <ProvinciaSelector provincias={provincias} seleccion={seleccion} codigoUsuario={codigoUsuario} conteos={conteos} onElegir={elegirProvincia} />
          )}
          <div className="basis-full" />
          <FiltrosBar categoria={filtroCategoria} tiempo={filtroTiempo} total={visibles.length} onCategoria={setFiltroCategoria} onTiempo={setFiltroTiempo} />
        </div>
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <WeatherCard lugar={clima.lugar} lon={clima.lon} lat={clima.lat} />
          {usuario ? (
            <div className="relative">
              <button type="button" onClick={() => setMenuUsuario((v) => !v)} className="vidrio btn px-4 py-2 text-sm" aria-expanded={menuUsuario}>
                👤 {usuario.nombre}
              </button>
              {menuUsuario && (
                <div className="vidrio absolute right-0 z-30 mt-2 flex w-52 flex-col gap-1 rounded-2xl p-2 text-sm">
                  <p className="px-3 py-1 text-xs text-slate-500">
                    ⭐ Nivel {usuario.nivel + 1} · {usuario.reputacion} {usuario.reputacion === 1 ? "punto" : "puntos"}
                  </p>
                  <button type="button" className="rounded-xl px-3 py-2 text-left hover:bg-indigo-50"
                    onClick={() => { setMenuUsuario(false); setDetalle(null); setPin(null); setPanel("mios"); }}>
                    📋 Mis reportes
                  </button>
                  {(usuario.rol === "moderador" || usuario.rol === "admin") && (
                    <a href="/admin" className="rounded-xl px-3 py-2 text-left hover:bg-indigo-50">🛡️ Panel de administración</a>
                  )}
                  <button type="button" className="rounded-xl px-3 py-2 text-left text-rose-700 hover:bg-rose-50"
                    onClick={() => { logout(); setMenuUsuario(false); cerrarPanel(); qc.removeQueries({ queryKey: ["mios"] }); }}>
                    Cerrar sesión
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => setPanel("auth")} className="vidrio btn px-4 py-2 text-sm">Ingresar</button>
          )}
        </div>
      </div>

      {/* Avisos de estado */}
      <div className="pointer-events-none absolute bottom-24 left-3 z-10 flex flex-col gap-2 sm:bottom-6 sm:left-4">
        {ubic.estado === "denegado" && <Nota>📍 Sin permiso de ubicación: elige tu provincia arriba.</Nota>}
        {errorEnVivo && <Nota>⚠️ Sin conexión con el servidor. Reintentando…</Nota>}
        {cola.pendientes > 0 && (
          <Nota>
            ⏳ {cola.pendientes} {cola.pendientes === 1 ? "reporte espera" : "reportes esperan"} conexión
            <span className="ml-2 inline-flex gap-2">
              <button type="button" className="font-semibold text-indigo-700 underline" onClick={() => void cola.vaciar()}>Reintentar</button>
              <button type="button" className="text-rose-700 underline" onClick={() => void cola.descartarTodo()}>Descartar</button>
            </span>
          </Nota>
        )}
      </div>

      {/* Botones flotantes */}
      <div className="pointer-events-none absolute bottom-6 right-4 z-10 flex flex-col items-end gap-3">
        {ubic.estado !== "pidiendo" && (
          <button type="button" aria-label="Centrar en mi ubicación" className="vidrio btn pointer-events-auto grid size-12 place-items-center text-lg"
            onClick={() => ubic.coords ? mapRef.current?.flyTo({ center: [ubic.coords.lon, ubic.coords.lat], zoom: 13, duration: 1200 }) : ubic.pedir()}>
            🎯
          </button>
        )}
        {verRiesgo && (
          <div className="vidrio pointer-events-auto rounded-2xl px-3 py-2 text-xs" role="status">
            <p className="font-semibold">
              Zonas de riesgo{filtroCategoria ? ` · ${filtroCategoria}` : ""}
              {riesgo.isLoading && " · cargando…"}
              {riesgo.isError && " · no disponible"}
              {riesgo.data && riesgo.data.features.length === 0 && " · sin zonas aún"}
            </p>
            <div className="mt-1 flex items-center gap-3 text-slate-600">
              {[["#facc15", "Bajo"], ["#fb923c", "Medio"], ["#dc2626", "Alto"]].map(([c, t]) => (
                <span key={t} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: c }} aria-hidden />{t}</span>
              ))}
            </div>
          </div>
        )}
        <button type="button" aria-pressed={verRiesgo} onClick={() => setVerRiesgo((v) => !v)}
          className={`btn pointer-events-auto px-4 py-2.5 text-sm ${verRiesgo ? "bg-rose-600 text-white" : "vidrio"}`}>
          🔥 Riesgo
        </button>
        {panel !== "reporte" && (
          <motion.button type="button" onClick={abrirReporte} whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }}
            className="btn pointer-events-auto bg-indigo-600 px-6 py-3.5 text-base text-white shadow-xl shadow-indigo-600/40 hover:bg-indigo-700">
            ＋ Reportar
          </motion.button>
        )}
      </div>

      {/* Cards desplegables */}
      <AnimatePresence mode="wait">
        {(panel || sel) && (
          <motion.div
            key={panel ?? "detalle"}
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            className="vidrio absolute inset-x-3 bottom-3 z-20 max-h-[52dvh] sm:max-h-[80dvh] overflow-auto rounded-3xl p-5 sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[26rem]"
            role="dialog"
            aria-label={panel === "auth" ? "Cuenta" : panel === "reporte" ? "Nuevo reporte" : panel === "mios" ? "Mis reportes" : "Detalle del reporte"}
          >
            {panel === "auth" && <AuthCard onCerrar={cerrarPanel} onListo={() => { setPanel("reporte"); if (ubic.coords && provUsuario) setPin(ubic.coords); }} />}
            {panel === "reporte" && <ReportCard pin={pin} provinciaPin={provinciaPin} enviando={enviando} onEnviar={enviar} onCerrar={cerrarPanel} />}
            {panel === "mios" && <MisReportesCard onVer={verMio} onCerrar={() => setPanel(null)} />}
            {!panel && sel && (
              <DetalleCard
                r={sel.properties}
                coords={ubic.coords}
                logueado={!!usuario}
                onCerrar={() => setDetalle(null)}
                onNecesitaLogin={() => { setDetalle(null); setPanel("auth"); }}
                onPedirUbicacion={ubic.pedir}
                onVotado={alVotar}
                avisar={avisar}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <Toast aviso={aviso} onCerrar={() => setAviso(null)} />
    </main>
  );
}

function Nota({ children }: { children: React.ReactNode }) {
  return <div className="vidrio pointer-events-auto rounded-2xl px-3 py-2 text-xs font-medium">{children}</div>;
}
