"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setOnUnauthorized, setToken } from "./api";
import type { Usuario } from "./types";

type Sesion = {
  usuario: Usuario | null;
  cargando: boolean; // restaurando la sesion guardada
  login: (email: string, password: string) => Promise<void>;
  registrar: (d: { nombre: string; apellido: string; correo: string; contrasena: string; turnstile?: string }) => Promise<void>;
  logout: () => void;
};

const Ctx = createContext<Sesion | null>(null);
const CLAVE = "sr.sesion";
const guardar = (token: string, usuario: Usuario) => sessionStorage.setItem(CLAVE, JSON.stringify({ token, usuario }));

export function SesionProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [cargando, setCargando] = useState(true);

  const logout = useCallback(() => {
    setToken(null);
    setUsuario(null);
    sessionStorage.removeItem(CLAVE);
  }, []);

  // sessionStorage: la sesion muere al cerrar la pestana y el token dura 60 min.
  // Se guarda tambien el usuario: si al recargar no hay red, la sesion sigue (y con ella la cola de reportes sin
  // conexion). El servidor siempre verifica el token y el rol; un 401 cierra la sesion (setOnUnauthorized).
  useEffect(() => {
    setOnUnauthorized(logout);
    const guardada = sessionStorage.getItem(CLAVE);
    if (guardada) {
      try {
        const { token, usuario: previo } = JSON.parse(guardada) as { token: string; usuario?: Usuario };
        setToken(token);
        if (previo) {
          setUsuario(previo);
          setCargando(false);
          api.me().then((u) => { setUsuario(u); guardar(token, u); }).catch(() => undefined);
        } else {
          api.me().then((u) => { setUsuario(u); guardar(token, u); }).catch(logout).finally(() => setCargando(false));
        }
      } catch {
        logout();
        setCargando(false);
      }
    } else setCargando(false);
    return () => setOnUnauthorized(null);
  }, [logout]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.login(email, password);
    setToken(r.access_token);
    guardar(r.access_token, r.usuario);
    setUsuario(r.usuario);
  }, []);

  const registrar = useCallback(
    async (d: { nombre: string; apellido: string; correo: string; contrasena: string; turnstile?: string }) => {
      await api.registrar(d);
      await login(d.correo, d.contrasena);
    },
    [login],
  );

  const valor = useMemo(() => ({ usuario, cargando, login, registrar, logout }), [usuario, cargando, login, registrar, logout]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSesion(): Sesion {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSesion fuera de SesionProvider");
  return c;
}
