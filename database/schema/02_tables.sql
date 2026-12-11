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
    id_provincia INTEGER REFERENCES provincias (id_provincia),  -- derivada de geom; NULL si cae fuera
    propiedades  JSONB NOT NULL DEFAULT '{}'::jsonb,
    geom         geometry(Point, 4326) NOT NULL,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS provincias_geom_gix      ON provincias USING GIST (geom);
CREATE INDEX IF NOT EXISTS reportes_geom_gix        ON reportes   USING GIST (geom);
CREATE INDEX IF NOT EXISTS reportes_creado_ix       ON reportes   (creado_en DESC);
CREATE INDEX IF NOT EXISTS incidentes_categoria_ix  ON incidentes (id_categoria);
