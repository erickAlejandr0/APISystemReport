-- Funciones y procedimiento que consume la API.

-- Devuelve el id del usuario creado. Falla con unique_violation si el correo existe.
CREATE OR REPLACE FUNCTION registrar_usuario(
    p_nombre     TEXT,
    p_apellido   TEXT,
    p_correo     TEXT,
    p_contrasena TEXT
) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_id INTEGER;
BEGIN
    INSERT INTO usuarios (nombre, apellido, correo, contrasena)
    VALUES (p_nombre, p_apellido, p_correo, crypt(p_contrasena, gen_salt('bf')))
    RETURNING id_usuario INTO v_id;
    RETURN v_id;
END;
$$;

-- Devuelve 0 filas si las credenciales no son validas. Nunca expone el hash.
CREATE OR REPLACE FUNCTION autenticar_usuario(p_email TEXT, p_password TEXT)
RETURNS TABLE (id_usuario INTEGER, nombre TEXT, apellido TEXT, correo TEXT)
LANGUAGE sql STABLE AS $$
    SELECT u.id_usuario, u.nombre, u.apellido, u.correo
    FROM usuarios u
    WHERE lower(u.correo) = lower(p_email)
      AND u.contrasena = crypt(p_password, u.contrasena);
$$;

CREATE OR REPLACE FUNCTION get_categorias()
RETURNS TABLE (id_categoria INTEGER, nombre TEXT)
LANGUAGE sql STABLE AS $$
    SELECT c.id_categoria, c.nombre FROM categorias c ORDER BY c.nombre;
$$;

CREATE OR REPLACE FUNCTION get_incidentes_por_categoria(p_id INTEGER)
RETURNS TABLE (id_incidente INTEGER, nombre TEXT)
LANGUAGE sql STABLE AS $$
    SELECT i.id_incidente, i.nombre
    FROM incidentes i
    WHERE i.id_categoria = p_id
    ORDER BY i.nombre;
$$;

-- Provincia que contiene el punto (lon, lat). Si cae en el mar o en el borde simplificado,
-- usa la mas cercana a menos de ~5 km. NULL si esta fuera de Panama.
CREATE OR REPLACE FUNCTION provincia_de_punto(p_lon DOUBLE PRECISION, p_lat DOUBLE PRECISION)
RETURNS TABLE (id_provincia INTEGER, codigo TEXT, nombre TEXT)
LANGUAGE sql STABLE AS $$
    WITH pt AS (SELECT ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326) AS g)
    SELECT p.id_provincia, p.codigo, p.nombre
    FROM provincias p, pt
    WHERE ST_DWithin(p.geom::geography, pt.g::geography, 5000)
    ORDER BY ST_Covers(p.geom, pt.g) DESC, ST_Distance(p.geom::geography, pt.g::geography)
    LIMIT 1;
$$;

-- p_geometry y p_properties llegan como texto JSON (la API usa json.dumps).
-- La provincia se calcula en el servidor: no se confia en lo que envie el cliente.
CREATE OR REPLACE PROCEDURE insertar_reportes(
    p_geometry     TEXT,
    p_properties   TEXT,
    p_id_incidente INTEGER
)
LANGUAGE plpgsql AS $$
DECLARE
    v_geom geometry(Point, 4326);
BEGIN
    v_geom := ST_SetSRID(ST_GeomFromGeoJSON(p_geometry), 4326);
    INSERT INTO reportes (id_incidente, id_provincia, propiedades, geom)
    VALUES (
        p_id_incidente,
        (SELECT id_provincia FROM provincia_de_punto(ST_X(v_geom), ST_Y(v_geom))),
        COALESCE(p_properties, '{}')::jsonb,
        v_geom
    );
END;
$$;
