"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";
import { actualizar, agregar, esperaMs, esReintentable, listar, quitar, vencido, type Pendiente } from "./cola";

const REVISION_MS = 30_000;

type Opciones = {
  idUsuario: number | null;
  /** Al abrir la app con reportes en cola: mostrarlos en el mapa como pendientes. */
  alRestaurar: (ps: Pendiente[]) => void;
  /** El servidor confirmo el reporte. */
  alEnviado: (p: Pendiente, idReporte: number) => void;
  /** El reporte salio de la cola sin enviarse (rechazado por el servidor, vencido o descartado a mano). */
  alDescartado: (p: Pendiente, motivo: string | null) => void;
};

/**
 * Vacia la cola de reportes sin conexion: al volver la red (evento `online`), al volver a la pestana,
 * al abrir la app y cada 30 s. Un solo vaciado a la vez; con la red caida se detiene en el primer fallo.
 */
export function useColaOffline(o: Opciones) {
  const [pendientes, setPendientes] = useState(0);
  const lock = useRef(false);
  const ref = useRef(o);
  useEffect(() => { ref.current = o; });

  const contar = useCallback(async () => {
    const id = ref.current.idUsuario;
    setPendientes(id == null ? 0 : (await listar(id).catch(() => [])).length);
  }, []);

  const vaciar = useCallback(async (forzar = false) => {
    const id = ref.current.idUsuario;
    if (id == null || lock.current) return;
    lock.current = true;
    try {
      for (const p of await listar(id)) {
        if (vencido(p)) {
          await quitar(p.clave);
          ref.current.alDescartado(p, "Un reporte pasó más de 24 horas sin conexión y se descartó.");
          continue;
        }
        if (!forzar && p.proximo > Date.now()) continue;
        try {
          const r = await api.crearReporte({ lon: p.lon, lat: p.lat, id_incidente: p.id_incidente, descripcion: p.descripcion, clave: p.clave });
          await quitar(p.clave);
          ref.current.alEnviado(p, r.id_reporte);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) break;   // sesion vencida: espera a que vuelva a entrar
          if (esReintentable(e)) {
            await actualizar({ ...p, intentos: p.intentos + 1, proximo: Date.now() + esperaMs(p.intentos + 1) });
            if (e instanceof ApiError && e.status === 0) break;   // sin red: no tiene sentido probar los demas
            continue;
          }
          await quitar(p.clave);   // el servidor lo rechazo de forma definitiva (p. ej. fuera de Panama)
          ref.current.alDescartado(p, `Un reporte guardado sin conexión no se pudo enviar: ${e instanceof ApiError ? e.message : "error inesperado"}`);
        }
      }
    } catch { /* IndexedDB no disponible: no hay cola que vaciar */ }
    finally {
      lock.current = false;
      await contar();
    }
  }, [contar]);

  /** Guarda un reporte que no se pudo enviar. Lanza un Error con mensaje para el usuario si no cabe o no hay almacenamiento. */
  const registrar = useCallback(async (p: Pendiente) => {
    await agregar(p);
    await contar();
  }, [contar]);

  const descartarTodo = useCallback(async () => {
    const id = ref.current.idUsuario;
    if (id == null) return;
    for (const p of await listar(id)) {
      await quitar(p.clave);
      ref.current.alDescartado(p, null);
    }
    await contar();
  }, [contar]);

  useEffect(() => {
    if (o.idUsuario == null) { setPendientes(0); return; }
    let vivo = true;
    listar(o.idUsuario).then((ps) => {
      if (!vivo) return;
      setPendientes(ps.length);
      if (ps.length) { ref.current.alRestaurar(ps); void vaciar(); }
    }).catch(() => undefined);
    return () => { vivo = false; };
  }, [o.idUsuario, vaciar]);

  useEffect(() => {
    const online = () => void vaciar(true);
    const visible = () => { if (document.visibilityState === "visible") void vaciar(); };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    const t = setInterval(() => void vaciar(), REVISION_MS);
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
      clearInterval(t);
    };
  }, [vaciar]);

  return { pendientes, registrar, vaciar: () => vaciar(true), descartarTodo };
}
