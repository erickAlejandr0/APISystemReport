import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from "geojson";

export type Categoria = { id_categoria: number; nombre: string };
export type Incidente = { id_incidente: number; nombre: string };
export type Rol = "ciudadano" | "moderador" | "admin";
export type Usuario = {
  id_usuario: number; nombre: string; apellido: string; correo: string;
  rol: Rol; reputacion: number; nivel: 0 | 1 | 2;
};

export type EstadoReporte = "activo" | "en_revision" | "resuelto" | "expirado" | "rechazado";
export type TipoVoto = "sigue" | "resuelto";
export type MotivoDenuncia = "falso" | "duplicado" | "ofensivo" | "otro";

export type ReporteProps = {
  id_reporte: number | string; // string = reporte optimista aun sin confirmar
  id_incidente: number;
  incidente: string;
  categoria: string;
  provincia: string | null;
  creado_en: string;
  actualizado_en: string;
  expira_en: string;
  estado: EstadoReporte;
  votos_sigue: number;
  votos_resuelto: number;
  confianza: number;
  descripcion?: string;
  color: string;
  pendiente?: boolean;
};
export type ReporteFeature = Feature<Point, ReporteProps>;
export type ReportesFC = FeatureCollection<Point, ReporteProps>;

export type ProvinciaProps = { id_provincia?: number; codigo: string; nombre: string };
export type ProvinciaFeature = Feature<Polygon | MultiPolygon, ProvinciaProps>;
export type ProvinciasFC = FeatureCollection<Polygon | MultiPolygon, ProvinciaProps>;

export type ReporteDetalle = {
  id_reporte: number;
  estado: EstadoReporte;
  incidente: string;
  categoria: string;
  provincia: string | null;
  descripcion: string | null;
  creado_en: string;
  expira_en: string;
  votos_sigue: number;
  votos_resuelto: number;
  confianza: number;
  es_mio: boolean;
  lon: number;
  lat: number;
  derivado_a: string[];
  mi_voto: TipoVoto | null;
  fotos: FotoPublica[];
  historial: { estado: EstadoReporte; origen: "autor" | "comunidad" | "moderador" | "sistema"; creado_en: string }[];
};

export type MiReporte = {
  id_reporte: number;
  incidente: string;
  categoria: string;
  provincia: string | null;
  estado: EstadoReporte;
  creado_en: string;
  expira_en: string;
  votos_sigue: number;
  votos_resuelto: number;
  confianza: number;
  lon: number;
  lat: number;
};

export type ResultadoVoto = { estado: EstadoReporte; votos_sigue: number; votos_resuelto: number };

export type FotoPublica = { id_foto: number; estado: "pendiente" | "visible"; url: string };

// ---- Panel de administracion ----
export type Autor = { id_usuario: number; nombre: string; correo: string; reputacion: number; baneado: boolean };
export type AdminResumen = {
  vigentes: number; resueltos: number; rechazados: number; ultimas_24h: number; denunciados: number;
  fotos_pendientes: number; usuarios: number; baneados: number;
  por_provincia: { provincia: string; n: number }[];
  por_categoria: { categoria: string; n: number }[];
};
export type AdminReporte = {
  id_reporte: number; incidente: string; categoria: string; provincia: string | null; estado: EstadoReporte;
  vencido: boolean; descripcion: string | null; creado_en: string; expira_en: string; confianza: number;
  votos_sigue: number; votos_resuelto: number; n_denuncias: number; n_fotos: number; autor: Autor; lon: number; lat: number;
};
export type AdminReporteDetalle = Omit<AdminReporte, "autor" | "vencido" | "n_fotos"> & {
  autor: Autor & { apellido: string };
  historial: { estado: EstadoReporte; origen: string; nota: string | null; creado_en: string; actor: string | null }[];
  denuncias: { motivo: MotivoDenuncia; creado_en: string }[];
  fotos: { id_foto: number; estado: "subiendo" | "pendiente" | "visible" | "retirada"; creado_en: string; url?: string }[];
};
export type AdminFoto = {
  id_foto: number; id_reporte: number; estado: "pendiente" | "visible" | "retirada"; incidente: string;
  creado_en: string; nota: string | null; url?: string; autor: Omit<Autor, "correo">;
};
export type AdminUsuario = {
  id_usuario: number; nombre: string; apellido: string; correo: string; rol: Rol; reputacion: number; nivel: number;
  baneado: boolean; creado_en: string; n_reportes: number; n_rechazados: number; n_denuncias_recibidas: number;
};
export type AdminAuditoria = {
  id_auditoria: number; actor: string | null; actor_correo: string | null; accion: string; entidad: string;
  id_entidad: string | null; detalle: Record<string, unknown>; creado_en: string;
};

export type ReglaRuteo = {
  id_regla: number; id_categoria: number | null; categoria: string | null; id_provincia: number | null;
  provincia: string | null; min_confianza: number; activo: boolean;
};
export type Institucion = {
  id_institucion: number; nombre: string; canal: "webhook" | "correo"; destino: string; tiene_secreto: boolean;
  activo: boolean; pendientes: number; enviados: number; fallidos: number; reglas: ReglaRuteo[];
};
export type AdminInstituciones = {
  instituciones: Institucion[]; categorias: { id_categoria: number; nombre: string }[]; provincias: { id_provincia: number; nombre: string }[];
};
export type EstadoEnvio = "pendiente" | "enviado" | "fallido" | "cancelado";
export type Envio = {
  id_envio: number; id_reporte: number; incidente: string; institucion: string; canal: "webhook" | "correo";
  estado: EstadoEnvio; intentos: number; proximo_intento: string; ultimo_error: string | null; creado_en: string; enviado_en: string | null;
};
export type ResumenMantenimiento = {
  expirados: number; encolados: number; enviados: number; fallidos: number; fotos_abandonadas: number; objetos_borrados: number; celdas_riesgo: number;
};

export type NivelRiesgo = "bajo" | "medio" | "alto";
export type RiesgoFC = {
  type: "FeatureCollection"; generado_en: string | null;
  features: { type: "Feature"; geometry: { type: "Polygon"; coordinates: number[][][] };
    properties: { riesgo: number; nivel: NivelRiesgo; reportes: number; recientes: number } }[];
};
export type PrediccionCelda = {
  lon: number; lat: number; riesgo: number; nivel: NivelRiesgo; reportes: number; recientes: number;
  categoria_top: string; ultimo_reporte: string; provincia: string | null;
};
export type PrediccionFoco = {
  lon: number; lat: number; reportes: number; ultimos_7d: number; previos_7d: number; tendencia: "sube" | "baja" | "estable";
  categoria_top: string; ultimo_reporte: string; provincia: string | null;
};
export type AdminPrediccion = {
  generado_en: string | null;
  parametros: { celda_km: number; vida_media_dias: number; foco_dias: number; foco_min_reportes: number };
  celdas: PrediccionCelda[]; focos: PrediccionFoco[];
  patrones: { por_hora: number[]; por_dia: number[]; total: number };
  backtest: { dias: number; celdas_con_historial: number; celdas_evaluadas: number; aciertos: number;
    tasa_modelo: number | null; tasa_base: number | null; suficiente: boolean };
};
