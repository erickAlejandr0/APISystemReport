-- Modelo simplificado: usuarios, catalogo, provincias (solo para ubicar/mostrar) y reportes.
-- El reporte guarda la coordenada exacta (geom, WGS84) y la provincia derivada en el servidor.

CREATE TABLE IF NOT EXISTS usuarios (
    id_usuario  SERIAL PRIMARY KEY,
    nombre      TEXT NOT NULL,
    apellido    TEXT NOT NULL,
    correo      TEXT NOT NULL,
    contrasena  TEXT NOT NULL,              -- hash bcrypt (pgcrypto), nunca texto plano
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS usuarios_correo_uk ON usuarios (lower(correo));

CREATE TABLE IF NOT EXISTS categorias (
    id_categoria SERIAL PRIMARY KEY,
    nombre       TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS incidentes (
    id_incidente SERIAL PRIMARY KEY,
    id_categoria INTEGER NOT NULL REFERENCES categorias (id_categoria),
    nombre       TEXT NOT NULL,
    UNIQUE (id_categoria, nombre)
);

-- 14 entradas: 10 provincias + 4 comarcas (fuente: Overture Maps, ver database/etl/).
CREATE TABLE IF NOT EXISTS provincias (
    id_provincia SERIAL PRIMARY KEY,
    codigo       TEXT NOT NULL UNIQUE,      -- p. ej. PA-8
    nombre       TEXT NOT NULL,
    geom         geometry(MultiPolygon, 4326) NOT NULL
);

CREATE TABLE IF NOT EXISTS reportes (
    id_reporte   SERIAL PRIMARY KEY,
    id_incidente INTEGER NOT NULL REFERENCES incidentes (id_incidente),
    id_usuario   INTEGER REFERENCES usuarios (id_usuario),      -- autor (viene del JWT, nunca del cliente)
    id_provincia INTEGER REFERENCES provincias (id_provincia),  -- derivada de geom; NULL si cae fuera
    propiedades  JSONB NOT NULL DEFAULT '{}'::jsonb,
    geom         geometry(Point, 4326) NOT NULL,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bases creadas antes de agregar el autor.
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS id_usuario INTEGER REFERENCES usuarios (id_usuario);

CREATE INDEX IF NOT EXISTS provincias_geom_gix      ON provincias USING GIST (geom);
CREATE INDEX IF NOT EXISTS reportes_geom_gix        ON reportes   USING GIST (geom);
CREATE INDEX IF NOT EXISTS reportes_creado_ix       ON reportes   (creado_en DESC);
CREATE INDEX IF NOT EXISTS reportes_usuario_ix       ON reportes   (id_usuario, creado_en DESC);
CREATE INDEX IF NOT EXISTS incidentes_categoria_ix  ON incidentes (id_categoria);

-- ---------------------------------------------------------------------------
-- Fase 1: roles, reputacion y ciclo de vida del reporte.
-- Todo es idempotente: se puede volver a aplicar sobre una base existente.
-- ---------------------------------------------------------------------------
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS rol TEXT NOT NULL DEFAULT 'ciudadano'
    CHECK (rol IN ('ciudadano', 'moderador', 'admin'));
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS reputacion INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS baneado BOOLEAN NOT NULL DEFAULT false;

-- Cuanto tiempo sigue vigente un reporte de este tipo (un bache dura semanas; un corte de agua, horas).
ALTER TABLE incidentes ADD COLUMN IF NOT EXISTS ttl_horas INTEGER NOT NULL DEFAULT 72 CHECK (ttl_horas > 0);

ALTER TABLE reportes ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'activo'
    CHECK (estado IN ('activo', 'en_revision', 'resuelto', 'expirado', 'rechazado'));
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS expira_en        TIMESTAMPTZ;
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS confianza        INTEGER NOT NULL DEFAULT 0;   -- 0..100
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS ronda            INTEGER NOT NULL DEFAULT 1;   -- cada cierre/reapertura abre una ronda de votos
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS votos_sigue      INTEGER NOT NULL DEFAULT 0;   -- de la ronda actual
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS votos_resuelto   INTEGER NOT NULL DEFAULT 0;   -- de la ronda actual
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS n_denuncias      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS confirmado       BOOLEAN NOT NULL DEFAULT false; -- ya dio reputacion al autor
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS resuelto_en      TIMESTAMPTZ;
ALTER TABLE reportes ADD COLUMN IF NOT EXISTS clave_idempotencia UUID;                      -- evita duplicados al reintentar (cola offline)

UPDATE reportes r
   SET expira_en = r.creado_en + make_interval(hours => i.ttl_horas)
  FROM incidentes i
 WHERE i.id_incidente = r.id_incidente AND r.expira_en IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS reportes_idem_uk       ON reportes (id_usuario, clave_idempotencia) WHERE clave_idempotencia IS NOT NULL;
CREATE INDEX IF NOT EXISTS reportes_actualizado_ix       ON reportes (actualizado_en DESC);
CREATE INDEX IF NOT EXISTS reportes_estado_exp_ix        ON reportes (estado, expira_en);

-- Votos de la comunidad: "sigue ahi" (confirma) o "ya se resolvio". Uno por usuario y ronda.
CREATE TABLE IF NOT EXISTS confirmaciones (
    id_confirmacion SERIAL PRIMARY KEY,
    id_reporte      INTEGER NOT NULL REFERENCES reportes (id_reporte) ON DELETE CASCADE,
    ronda           INTEGER NOT NULL,
    id_usuario      INTEGER NOT NULL REFERENCES usuarios (id_usuario),
    tipo            TEXT NOT NULL CHECK (tipo IN ('sigue', 'resuelto')),
    votado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id_reporte, ronda, id_usuario)
);
CREATE INDEX IF NOT EXISTS confirmaciones_usuario_ix ON confirmaciones (id_usuario, votado_en DESC);

CREATE TABLE IF NOT EXISTS denuncias (
    id_denuncia SERIAL PRIMARY KEY,
    id_reporte  INTEGER NOT NULL REFERENCES reportes (id_reporte) ON DELETE CASCADE,
    id_usuario  INTEGER NOT NULL REFERENCES usuarios (id_usuario),
    motivo      TEXT NOT NULL CHECK (motivo IN ('falso', 'duplicado', 'ofensivo', 'otro')),
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id_reporte, id_usuario)
);
CREATE INDEX IF NOT EXISTS denuncias_usuario_ix ON denuncias (id_usuario, creado_en DESC);

-- Historial de estados de cada reporte (linea de tiempo publica y trazabilidad).
CREATE TABLE IF NOT EXISTS reporte_estados (
    id_historial    SERIAL PRIMARY KEY,
    id_reporte      INTEGER NOT NULL REFERENCES reportes (id_reporte) ON DELETE CASCADE,
    estado_anterior TEXT,
    estado_nuevo    TEXT NOT NULL,
    id_actor        INTEGER REFERENCES usuarios (id_usuario),       -- NULL = sistema
    origen          TEXT NOT NULL CHECK (origen IN ('autor', 'comunidad', 'moderador', 'sistema')),
    nota            TEXT,                                           -- interna: no se expone al publico
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reporte_estados_reporte_ix ON reporte_estados (id_reporte, id_historial);

-- Registro de acciones de moderadores y administradores.
CREATE TABLE IF NOT EXISTS auditoria (
    id_auditoria SERIAL PRIMARY KEY,
    id_actor     INTEGER REFERENCES usuarios (id_usuario),
    accion       TEXT NOT NULL,
    entidad      TEXT NOT NULL,
    id_entidad   TEXT,
    detalle      JSONB NOT NULL DEFAULT '{}'::jsonb,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auditoria_creado_ix ON auditoria (creado_en DESC);

-- ---------------------------------------------------------------------------
-- Fase 2: fotos de los reportes. El archivo vive en el almacen de objetos (GCS); aqui solo
-- el registro. Nivel 0 = premoderada ('pendiente'); nivel >= 1 = visible y se revisa despues.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fotos (
    id_foto       SERIAL PRIMARY KEY,
    id_reporte    INTEGER NOT NULL REFERENCES reportes (id_reporte) ON DELETE CASCADE,
    id_usuario    INTEGER NOT NULL REFERENCES usuarios (id_usuario),
    clave_objeto  TEXT NOT NULL UNIQUE,     -- ruta dentro del bucket; nunca se expone tal cual
    tipo_mime     TEXT NOT NULL CHECK (tipo_mime IN ('image/jpeg', 'image/webp')),
    bytes         INTEGER,
    estado        TEXT NOT NULL DEFAULT 'subiendo'
                  CHECK (estado IN ('subiendo', 'pendiente', 'visible', 'retirada')),
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    moderado_por  INTEGER REFERENCES usuarios (id_usuario),
    moderado_en   TIMESTAMPTZ,
    nota          TEXT                       -- interna
);
CREATE INDEX IF NOT EXISTS fotos_reporte_ix ON fotos (id_reporte);
CREATE INDEX IF NOT EXISTS fotos_estado_ix  ON fotos (estado, creado_en);
CREATE INDEX IF NOT EXISTS fotos_usuario_ix ON fotos (id_usuario, creado_en DESC);

-- ---------------------------------------------------------------------------
-- Fase 3: instituciones, reglas de ruteo y cola de envios (outbox con reintentos).
-- Una regla dice "esta institucion recibe los reportes de esta categoria / provincia con al menos
-- tal confianza" (NULL = cualquiera). Los envios se encolan en la base y los despacha el mantenimiento.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS instituciones (
    id_institucion SERIAL PRIMARY KEY,
    nombre         TEXT NOT NULL CHECK (length(nombre) BETWEEN 2 AND 120),
    canal          TEXT NOT NULL CHECK (canal IN ('webhook', 'correo')),
    destino        TEXT NOT NULL CHECK (length(destino) BETWEEN 5 AND 500),   -- URL https o correo
    secreto        TEXT,                    -- firma HMAC del webhook; nunca se devuelve por la API
    activo         BOOLEAN NOT NULL DEFAULT true,
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS instituciones_nombre_uk ON instituciones (lower(nombre));

CREATE TABLE IF NOT EXISTS reglas_ruteo (
    id_regla       SERIAL PRIMARY KEY,
    id_institucion INTEGER NOT NULL REFERENCES instituciones (id_institucion) ON DELETE CASCADE,
    id_categoria   INTEGER REFERENCES categorias (id_categoria),
    id_provincia   INTEGER REFERENCES provincias (id_provincia),
    min_confianza  INTEGER NOT NULL DEFAULT 0 CHECK (min_confianza BETWEEN 0 AND 100),
    activo         BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS reglas_institucion_ix ON reglas_ruteo (id_institucion);

CREATE TABLE IF NOT EXISTS envios (
    id_envio        SERIAL PRIMARY KEY,
    id_reporte      INTEGER NOT NULL REFERENCES reportes (id_reporte) ON DELETE CASCADE,
    id_institucion  INTEGER NOT NULL REFERENCES instituciones (id_institucion) ON DELETE CASCADE,
    estado          TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviado', 'fallido', 'cancelado')),
    intentos        INTEGER NOT NULL DEFAULT 0,
    proximo_intento TIMESTAMPTZ NOT NULL DEFAULT now(),
    ultimo_error    TEXT,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    enviado_en      TIMESTAMPTZ,
    UNIQUE (id_reporte, id_institucion)     -- un reporte se deriva una sola vez a cada institucion
);
CREATE INDEX IF NOT EXISTS envios_cola_ix ON envios (proximo_intento) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS envios_estado_ix ON envios (estado, creado_en DESC);
