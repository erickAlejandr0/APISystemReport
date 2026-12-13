import type {
  AdminAuditoria, AdminFoto, AdminPrediccion, RiesgoFC, AdminInstituciones, Envio, EstadoEnvio, ResumenMantenimiento, AdminReporte, AdminReporteDetalle, AdminResumen, AdminUsuario, Categoria, Incidente, MiReporte, MotivoDenuncia, ReporteDetalle, ReporteFeature, ReportesFC,
  ResultadoVoto, Rol, TipoVoto, Usuario,
} from "./types";
import { colorDe } from "./geo";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;
export const setToken = (t: string | null) => { token = t; };
export const setOnUnauthorized = (fn: (() => void) | null) => { onUnauthorized = fn; };

async function req<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method: init?.method ?? "GET",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
    });
  } catch {
    throw new ApiError(0, "No se pudo conectar con el servidor. Revisa tu conexión.");
  }
  if (res.ok) return (await res.json()) as T;

  let mensaje = "Ocurrió un error inesperado.";
  try {
    const data = await res.json();
    if (typeof data?.detail === "string") mensaje = data.detail;
    else if (res.status === 422) mensaje = "Revisa los datos ingresados.";
  } catch { /* cuerpo no JSON */ }
  // Un 401 con token = sesion vencida. Sin token es solo "credenciales incorrectas" y se muestra tal cual.
  if (res.status === 401 && token) onUnauthorized?.();
  throw new ApiError(res.status, mensaje);
}

export const api = {
  login: (email: string, password: string) =>
    req<{ access_token: string; usuario: Usuario }>("/usuarios/autenticar", { method: "POST", body: { email, password } }),
  registrar: (d: { nombre: string; apellido: string; correo: string; contrasena: string; turnstile?: string }) =>
    req<{ id_usuario: number }>("/usuarios/registrar", { method: "POST", body: d }),
  me: () => req<Usuario>("/usuarios/me"),
  categorias: () => req<Categoria[]>("/reportes/loadCategoria"),
  incidentes: (idCategoria: number) => req<Incidente[]>(`/reportes/loadIncidentes/${idCategoria}`),
  crearReporte: (d: { lon: number; lat: number; id_incidente: number; descripcion?: string; clave?: string }) =>
    req<{ id_reporte: number }>("/reportes/crearReporte", {
      method: "POST",
      body: {
        id_incidente: d.id_incidente,
        clave: d.clave,
        geojson: {
          type: "Feature",
          properties: d.descripcion ? { descripcion: d.descripcion } : {},
          geometry: { type: "Point", coordinates: [d.lon, d.lat] },
        },
      },
    }),
  detalle: (id: number) => req<ReporteDetalle>(`/reportes/${id}`),
  misReportes: () => req<MiReporte[]>("/reportes/mios"),
  votar: (id: number, tipo: TipoVoto, pos: { lon: number; lat: number }) =>
    req<ResultadoVoto>(`/reportes/${id}/votar`, { method: "POST", body: { tipo, ...pos } }),
  denunciar: (id: number, motivo: MotivoDenuncia) =>
    req<{ denuncia: boolean }>(`/reportes/${id}/denunciar`, { method: "POST", body: { motivo } }),
  reservarFoto: (idReporte: number, tipo: string) =>
    req<{ id_foto: number; subida: { url: string; metodo: "PUT"; headers: Record<string, string> } }>(
      `/reportes/${idReporte}/fotos`, { method: "POST", body: { tipo } }),
  confirmarFoto: (idFoto: number) => req<{ estado: "visible" | "pendiente" }>(`/fotos/${idFoto}/confirmar`, { method: "POST" }),
  reportes: async (since?: string, signal?: AbortSignal): Promise<ReporteFeature[]> => {
    const q = since ? `?since=${encodeURIComponent(since)}` : "";
    const fc = await req<ReportesFC | null>(`/capas/reportes${q}`, { signal });
    return (fc?.features ?? []).map((f) => ({
      ...f,
      properties: { ...f.properties, color: colorDe(f.properties.categoria) },
    }));
  },
};

/** Sube una foto: reserva la subida, la envia directo al almacen (sin credenciales de la API) y la confirma. */
export async function subirFoto(idReporte: number, foto: Blob): Promise<"visible" | "pendiente"> {
  const { id_foto, subida } = await api.reservarFoto(idReporte, foto.type);
  let res: Response;
  try {
    res = await fetch(subida.url, { method: subida.metodo, headers: subida.headers, body: foto, credentials: "omit" });
  } catch {
    throw new ApiError(0, "No se pudo subir la foto. Revisa tu conexión.");
  }
  if (!res.ok) throw new ApiError(res.status, "No se pudo subir la foto.");
  return (await api.confirmarFoto(id_foto)).estado;
}

const qs = (p: Record<string, string | number | boolean | undefined | null>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
};

export const admin = {
  resumen: () => req<AdminResumen>("/admin/resumen"),
  reportes: (p: { estado?: string; denunciados?: boolean; q?: string; offset?: number }) =>
    req<{ total: number; items: AdminReporte[] }>(`/admin/reportes${qs({ ...p, limit: 30 })}`),
  reporte: (id: number) => req<AdminReporteDetalle>(`/admin/reportes/${id}`),
  estadoReporte: (id: number, estado: "activo" | "resuelto" | "rechazado", nota?: string) =>
    req<{ estado: string }>(`/admin/reportes/${id}/estado`, { method: "POST", body: { estado, nota: nota || undefined } }),
  fotos: (estado: "pendiente" | "visible" | "retirada") => req<AdminFoto[]>(`/admin/fotos${qs({ estado, limit: 60 })}`),
  moderarFoto: (id: number, accion: "aprobar" | "retirar", nota?: string) =>
    req<{ estado: string }>(`/admin/fotos/${id}/moderar`, { method: "POST", body: { accion, nota: nota || undefined } }),
  usuarios: (q?: string) => req<AdminUsuario[]>(`/admin/usuarios${qs({ q, limit: 60 })}`),
  editarUsuario: (id: number, cambios: { rol?: Rol; baneado?: boolean }) =>
    req<{ id_usuario: number; rol: Rol; baneado: boolean }>(`/admin/usuarios/${id}`, { method: "POST", body: cambios }),
  auditoria: () => req<AdminAuditoria[]>("/admin/auditoria?limit=150"),
  instituciones: () => req<AdminInstituciones>("/admin/instituciones"),
  guardarInstitucion: (id: number | null, d: { nombre: string; canal: "webhook" | "correo"; destino: string; secreto?: string | null; activo: boolean }) =>
    req<{ id_institucion: number }>(id ? `/admin/instituciones/${id}` : "/admin/instituciones", { method: id ? "PUT" : "POST", body: d }),
  guardarRegla: (idInstitucion: number, idRegla: number | null, d: { id_categoria: number | null; id_provincia: number | null; min_confianza: number; activo: boolean }) =>
    req<{ id_regla: number }>(
      idRegla ? `/admin/instituciones/${idInstitucion}/reglas/${idRegla}` : `/admin/instituciones/${idInstitucion}/reglas`,
      { method: idRegla ? "PUT" : "POST", body: d }),
  borrarRegla: (id: number) => req<{ borrada: boolean }>(`/admin/reglas/${id}/borrar`, { method: "POST" }),
  envios: (estado?: EstadoEnvio) => req<Envio[]>(`/admin/envios${qs({ estado, limit: 60 })}`),
  accionEnvio: (id: number, accion: "reintentar" | "cancelar") =>
    req<{ estado: EstadoEnvio }>(`/admin/envios/${id}`, { method: "POST", body: { accion } }),
  mantenimiento: () => req<ResumenMantenimiento>("/admin/mantenimiento", { method: "POST" }),
  prediccion: (categoria?: string) => req<AdminPrediccion>(`/admin/prediccion${qs({ categoria })}`),
  refrescarPrediccion: () => req<{ filas: number }>("/admin/prediccion/refrescar", { method: "POST" }),
};

export const prediccion = {
  riesgo: (categoria?: string | null) => req<RiesgoFC>(`/prediccion/riesgo${qs({ categoria })}`),
};
