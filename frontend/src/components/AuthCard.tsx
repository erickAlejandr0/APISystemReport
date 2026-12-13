"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { useSesion } from "@/lib/session";
import Turnstile, { TURNSTILE_SITE_KEY } from "./Turnstile";

const login = z.object({
  correo: z.string().email("Correo no válido"),
  contrasena: z.string().min(1, "Ingresa tu contraseña"),
});
const registro = z.object({
  nombre: z.string().trim().min(1, "Ingresa tu nombre").max(60),
  apellido: z.string().trim().min(1, "Ingresa tu apellido").max(60),
  correo: z.string().email("Correo no válido").max(254),
  contrasena: z.string().min(8, "Mínimo 8 caracteres").max(72, "Máximo 72 caracteres"),
});

export default function AuthCard({ onListo, onCerrar }: { onListo: () => void; onCerrar: () => void }) {
  const { login: entrar, registrar } = useSesion();
  const [modo, setModo] = useState<"login" | "registro">("login");
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [ts, setTs] = useState<string | null>(null);
  const [tsKey, setTsKey] = useState(0); // el token de Turnstile es de un solo uso: se pide otro tras un fallo
  const alToken = useCallback((t: string | null) => setTs(t), []);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (cargando) return;
    const datos = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const r = (modo === "login" ? login : registro).safeParse(datos);
    if (!r.success) return setError(r.error.issues[0].message);
    if (modo === "registro" && TURNSTILE_SITE_KEY && !ts) return setError("Estamos verificando que eres una persona. Intenta de nuevo en un momento.");
    setError(null);
    setCargando(true);
    try {
      if (modo === "login") await entrar(r.data.correo, r.data.contrasena);
      else await registrar({ ...(r.data as z.infer<typeof registro>), turnstile: ts ?? undefined });
      onListo();
    } catch (err) {
      if (modo === "registro") { setTs(null); setTsKey((k) => k + 1); }
      setError(err instanceof ApiError ? (err.status === 429 ? "Demasiados intentos. Espera un momento." : err.message) : "Ocurrió un error inesperado.");
    } finally {
      setCargando(false);
    }
  }

  return (
    <div>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-bold">{modo === "login" ? "Inicia sesión" : "Crea tu cuenta"}</h2>
          <p className="text-sm text-slate-600">Necesitas una cuenta para reportar. Así evitamos el spam.</p>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">✕</button>
      </div>

      <form onSubmit={enviar} className="mt-3 space-y-2.5" noValidate>
        {modo === "registro" && (
          <div className="grid grid-cols-2 gap-2">
            <Campo name="nombre" label="Nombre" autoComplete="given-name" />
            <Campo name="apellido" label="Apellido" autoComplete="family-name" />
          </div>
        )}
        <Campo name="correo" label="Correo" type="email" autoComplete="email" />
        <Campo name="contrasena" label="Contraseña" type="password" autoComplete={modo === "login" ? "current-password" : "new-password"} />
        {modo === "registro" && <Turnstile key={tsKey} onToken={alToken} />}
        {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <button disabled={cargando} className="btn w-full bg-indigo-600 py-2.5 text-white hover:bg-indigo-700 disabled:opacity-60">
          {cargando ? "Un momento…" : modo === "login" ? "Entrar" : "Crear cuenta"}
        </button>
      </form>
      <button type="button" className="mt-2 w-full text-center text-sm text-indigo-700 hover:underline" onClick={() => { setModo(modo === "login" ? "registro" : "login"); setError(null); }}>
        {modo === "login" ? "¿No tienes cuenta? Regístrate" : "¿Ya tienes cuenta? Inicia sesión"}
      </button>
    </div>
  );
}

function Campo({ name, label, type = "text", autoComplete }: { name: string; label: string; type?: string; autoComplete?: string }) {
  return (
    <label className="block text-xs font-medium text-slate-600">
      {label}
      <input name={name} type={type} autoComplete={autoComplete} maxLength={254} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900" />
    </label>
  );
}
