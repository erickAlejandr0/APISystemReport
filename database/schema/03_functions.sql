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

-- Nivel de confianza del usuario segun su reputacion: 0 nuevo, 1 confiable, 2 veterano.
CREATE OR REPLACE FUNCTION nivel_reputacion(p_reputacion INTEGER) RETURNS INTEGER
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_reputacion >= 20 THEN 2 WHEN p_reputacion >= 5 THEN 1 ELSE 0 END;
$$;

-- Confianza de un reporte (0..100): base segun el nivel del autor + 10 por voto "sigue ahi" (max 30).
CREATE OR REPLACE FUNCTION calcular_confianza(p_reputacion INTEGER, p_votos_sigue INTEGER) RETURNS INTEGER
LANGUAGE sql IMMUTABLE AS $$
    SELECT LEAST(100, 20 + 20 * nivel_reputacion(p_reputacion) + LEAST(30, 10 * p_votos_sigue));
$$;

-- Devuelve 0 filas si las credenciales no son validas. Nunca expone el hash.
-- La firma cambio (rol, reputacion...): hay que borrar la anterior.
DROP FUNCTION IF EXISTS autenticar_usuario(TEXT, TEXT);
CREATE FUNCTION autenticar_usuario(p_email TEXT, p_password TEXT)
RETURNS TABLE (id_usuario INTEGER, nombre TEXT, apellido TEXT, correo TEXT,
               rol TEXT, reputacion INTEGER, nivel INTEGER, baneado BOOLEAN)
LANGUAGE sql STABLE AS $$
    SELECT u.id_usuario, u.nombre, u.apellido, u.correo,
           u.rol, u.reputacion, nivel_reputacion(u.reputacion), u.baneado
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

-- Reemplaza al antiguo procedimiento insertar_reportes (que no conocia al autor).
DROP PROCEDURE IF EXISTS insertar_reportes(TEXT, TEXT, INTEGER);

-- Cambia el estado de un reporte y deja constancia en el historial.
CREATE OR REPLACE FUNCTION reporte_set_estado(
    p_id_reporte INTEGER, p_nuevo TEXT, p_actor INTEGER, p_origen TEXT, p_nota TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
    v_ant TEXT;
BEGIN
    SELECT estado INTO v_ant FROM reportes WHERE id_reporte = p_id_reporte;
    UPDATE reportes SET estado = p_nuevo, actualizado_en = now() WHERE id_reporte = p_id_reporte;
    INSERT INTO reporte_estados (id_reporte, estado_anterior, estado_nuevo, id_actor, origen, nota)
    VALUES (p_id_reporte, v_ant, p_nuevo, p_actor, p_origen, p_nota);
END;
$$;

-- Crea un reporte aplicando las reglas anti-abuso EN LA BASE (valen para todas las
-- instancias de la API, a diferencia de un contador en memoria). Devuelve id_reporte.
-- El cupo crece con la reputacion del autor: nivel 0/1/2 = 5/8/12 por ventana y 30/50/80 por dia.
-- Si llega la misma p_clave del mismo usuario, devuelve el reporte ya creado (reintento seguro).
-- Errores (SQLSTATE propio, la API los traduce a HTTP):
--   PR001 limite (429)  PR002 duplicado cercano (409)  PR003 fuera de Panama (422)
--   PR004 incidente inexistente (422)  PR005 cuenta restringida (403)
DROP FUNCTION IF EXISTS crear_reporte(INTEGER, TEXT, TEXT, INTEGER, INTEGER, INTERVAL, INTEGER, DOUBLE PRECISION);
CREATE OR REPLACE FUNCTION crear_reporte(
    p_id_usuario   INTEGER,
    p_geometry     TEXT,
    p_properties   TEXT,
    p_id_incidente INTEGER,
    p_clave        UUID DEFAULT NULL,
    p_max_ventana  INTEGER DEFAULT NULL,
    p_ventana      INTERVAL DEFAULT '10 minutes',
    p_max_dia      INTEGER DEFAULT NULL,
    p_dup_metros   DOUBLE PRECISION DEFAULT 50
) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_geom    geometry(Point, 4326);
    v_prov    INTEGER;
    v_id      INTEGER;
    v_ttl     INTEGER;
    v_rep     INTEGER;
    v_baneado BOOLEAN;
    v_nivel   INTEGER;
BEGIN
    -- Serializa los reportes del mismo usuario: evita saltarse el limite con peticiones paralelas.
    PERFORM pg_advisory_xact_lock(p_id_usuario);

    SELECT u.reputacion, u.baneado INTO v_rep, v_baneado FROM usuarios u WHERE u.id_usuario = p_id_usuario;
    IF NOT FOUND OR v_baneado THEN
        RAISE EXCEPTION 'Cuenta restringida' USING ERRCODE = 'PR005';
    END IF;

    IF p_clave IS NOT NULL THEN
        SELECT r.id_reporte INTO v_id FROM reportes r
         WHERE r.id_usuario = p_id_usuario AND r.clave_idempotencia = p_clave;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;

    SELECT i.ttl_horas INTO v_ttl FROM incidentes i WHERE i.id_incidente = p_id_incidente;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Incidente inexistente' USING ERRCODE = 'PR004';
    END IF;

    v_geom := ST_SetSRID(ST_GeomFromGeoJSON(p_geometry), 4326);
    SELECT pp.id_provincia INTO v_prov FROM provincia_de_punto(ST_X(v_geom), ST_Y(v_geom)) pp;
    IF v_prov IS NULL THEN
        RAISE EXCEPTION 'La ubicacion esta fuera de Panama' USING ERRCODE = 'PR003';
    END IF;

    v_nivel := nivel_reputacion(v_rep);
    IF (SELECT count(*) FROM reportes
         WHERE id_usuario = p_id_usuario AND creado_en > now() - p_ventana)
            >= COALESCE(p_max_ventana, (ARRAY[5, 8, 12])[v_nivel + 1])
       OR (SELECT count(*) FROM reportes
            WHERE id_usuario = p_id_usuario AND creado_en > now() - interval '1 day')
            >= COALESCE(p_max_dia, (ARRAY[30, 50, 80])[v_nivel + 1]) THEN
        RAISE EXCEPTION 'Demasiados reportes en poco tiempo' USING ERRCODE = 'PR001';
    END IF;

    IF EXISTS (SELECT 1 FROM reportes
                WHERE id_usuario = p_id_usuario
                  AND id_incidente = p_id_incidente
                  AND creado_en > now() - p_ventana
                  AND ST_DWithin(geom::geography, v_geom::geography, p_dup_metros)) THEN
        RAISE EXCEPTION 'Ya reportaste este incidente en este lugar' USING ERRCODE = 'PR002';
    END IF;

    INSERT INTO reportes (id_usuario, id_incidente, id_provincia, propiedades, geom,
                          expira_en, confianza, clave_idempotencia)
    VALUES (p_id_usuario, p_id_incidente, v_prov, COALESCE(p_properties, '{}')::jsonb, v_geom,
            now() + make_interval(hours => v_ttl), calcular_confianza(v_rep, 0), p_clave)
    RETURNING id_reporte INTO v_id;

    INSERT INTO reporte_estados (id_reporte, estado_anterior, estado_nuevo, id_actor, origen)
    VALUES (v_id, NULL, 'activo', p_id_usuario, 'autor');
    RETURN v_id;
END;
$$;

-- Voto de la comunidad sobre un reporte: 'sigue' (confirma que sigue ahi) o 'resuelto'.
-- Reglas: hay que estar a menos de p_metros del reporte (el autor puede cerrar el suyo desde donde sea);
-- el autor no puede confirmar el suyo; 3 votos "resuelto" (y mas que "sigue") lo cierran; 2 votos "sigue"
-- en las 48 h siguientes lo reabren; cada voto "sigue" alarga la vigencia; la 2.a confirmacion da +1 de
-- reputacion al autor (una sola vez por reporte).
-- Errores: PR001 demasiados votos (429)  PR005 cuenta restringida (403)  PR006 reporte no disponible (404)
--          PR007 demasiado lejos (422)  PR008 es tu propio reporte (422)
CREATE OR REPLACE FUNCTION votar_reporte(
    p_id_usuario INTEGER,
    p_id_reporte INTEGER,
    p_tipo       TEXT,
    p_lon        DOUBLE PRECISION,
    p_lat        DOUBLE PRECISION,
    p_metros     DOUBLE PRECISION DEFAULT 500
) RETURNS TABLE (estado_final TEXT, sigue INTEGER, resuelto INTEGER)
LANGUAGE plpgsql AS $$
DECLARE
    r         reportes%ROWTYPE;
    v_baneado BOOLEAN;
    v_rep     INTEGER;
    v_ttl     INTEGER;
    v_sigue   INTEGER;
    v_res     INTEGER;
    v_nuevo   TEXT;
    v_origen  TEXT;
BEGIN
    IF p_tipo NOT IN ('sigue', 'resuelto') THEN
        RAISE EXCEPTION 'Tipo de voto invalido' USING ERRCODE = '22023';
    END IF;

    SELECT u.baneado INTO v_baneado FROM usuarios u WHERE u.id_usuario = p_id_usuario;
    IF NOT FOUND OR v_baneado THEN
        RAISE EXCEPTION 'Cuenta restringida' USING ERRCODE = 'PR005';
    END IF;

    SELECT * INTO r FROM reportes WHERE id_reporte = p_id_reporte FOR UPDATE;
    IF NOT FOUND OR r.estado IN ('rechazado', 'expirado')
       OR (r.estado IN ('activo', 'en_revision') AND r.expira_en <= now())
       OR (r.estado = 'resuelto' AND (p_tipo <> 'sigue' OR r.resuelto_en < now() - interval '48 hours')) THEN
        RAISE EXCEPTION 'Reporte no disponible' USING ERRCODE = 'PR006';
    END IF;

    IF r.id_usuario = p_id_usuario THEN
        IF p_tipo = 'sigue' THEN
            RAISE EXCEPTION 'No puedes confirmar tu propio reporte' USING ERRCODE = 'PR008';
        END IF;
    ELSIF NOT ST_DWithin(r.geom::geography,
                         ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography, p_metros) THEN
        RAISE EXCEPTION 'Estas demasiado lejos del reporte' USING ERRCODE = 'PR007';
    END IF;

    IF (SELECT count(*) FROM confirmaciones c
         WHERE c.id_usuario = p_id_usuario AND c.votado_en > now() - interval '1 hour') >= 30 THEN
        RAISE EXCEPTION 'Demasiadas acciones en poco tiempo' USING ERRCODE = 'PR001';
    END IF;

    INSERT INTO confirmaciones (id_reporte, ronda, id_usuario, tipo)
    VALUES (p_id_reporte, r.ronda, p_id_usuario, p_tipo)
    ON CONFLICT (id_reporte, ronda, id_usuario) DO UPDATE SET tipo = EXCLUDED.tipo, votado_en = now();

    SELECT count(*) FILTER (WHERE c.tipo = 'sigue'),
           count(*) FILTER (WHERE c.tipo = 'resuelto' AND c.id_usuario <> r.id_usuario)
      INTO v_sigue, v_res
      FROM confirmaciones c WHERE c.id_reporte = p_id_reporte AND c.ronda = r.ronda;

    SELECT i.ttl_horas INTO v_ttl FROM incidentes i WHERE i.id_incidente = r.id_incidente;

    v_nuevo := NULL;
    IF r.estado IN ('activo', 'en_revision') THEN
        IF r.id_usuario = p_id_usuario AND p_tipo = 'resuelto' THEN
            v_nuevo := 'resuelto'; v_origen := 'autor';
        ELSIF v_res >= 3 AND v_res > v_sigue THEN
            v_nuevo := 'resuelto'; v_origen := 'comunidad';
        END IF;
    ELSIF r.estado = 'resuelto' AND v_sigue >= 2 THEN
        v_nuevo := 'activo'; v_origen := 'comunidad';
    END IF;

    IF v_nuevo IS NOT NULL THEN
        -- Cierre o reapertura: se abre una ronda de votos nueva.
        PERFORM reporte_set_estado(p_id_reporte, v_nuevo, p_id_usuario, v_origen);
        UPDATE reportes
           SET ronda = ronda + 1, votos_sigue = 0, votos_resuelto = 0,
               resuelto_en = CASE WHEN v_nuevo = 'resuelto' THEN now() END,
               expira_en = CASE WHEN v_nuevo = 'activo' THEN now() + make_interval(hours => v_ttl) ELSE expira_en END
         WHERE id_reporte = p_id_reporte;
    ELSE
        SELECT u.reputacion INTO v_rep FROM usuarios u WHERE u.id_usuario = r.id_usuario;
        UPDATE reportes
           SET votos_sigue = v_sigue, votos_resuelto = v_res,
               confianza = calcular_confianza(v_rep, v_sigue),
               expira_en = CASE WHEN p_tipo = 'sigue' AND estado = 'activo'
                                THEN GREATEST(expira_en, now() + make_interval(hours => GREATEST(v_ttl / 2, 1)))
                                ELSE expira_en END,
               actualizado_en = now()
         WHERE id_reporte = p_id_reporte;

        IF v_sigue >= 2 AND NOT r.confirmado THEN
            UPDATE reportes SET confirmado = true WHERE id_reporte = p_id_reporte;
            UPDATE usuarios SET reputacion = reputacion + 1 WHERE id_usuario = r.id_usuario;
        END IF;
    END IF;

    RETURN QUERY SELECT rr.estado, rr.votos_sigue, rr.votos_resuelto FROM reportes rr WHERE rr.id_reporte = p_id_reporte;
END;
$$;

-- Denuncia un reporte (falso, duplicado, ofensivo...). Devuelve el total de denuncias.
-- No cambia el estado: alimenta la cola de moderacion. Errores: PR001 PR005 PR006 PR008, PR009 ya denunciado (409).
CREATE OR REPLACE FUNCTION denunciar_reporte(p_id_usuario INTEGER, p_id_reporte INTEGER, p_motivo TEXT)
RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_baneado BOOLEAN;
    v_autor   INTEGER;
    v_estado  TEXT;
    v_n       INTEGER;
BEGIN
    SELECT u.baneado INTO v_baneado FROM usuarios u WHERE u.id_usuario = p_id_usuario;
    IF NOT FOUND OR v_baneado THEN
        RAISE EXCEPTION 'Cuenta restringida' USING ERRCODE = 'PR005';
    END IF;

    SELECT r.id_usuario, r.estado INTO v_autor, v_estado FROM reportes r WHERE r.id_reporte = p_id_reporte;
    IF NOT FOUND OR v_estado = 'rechazado' THEN
        RAISE EXCEPTION 'Reporte no disponible' USING ERRCODE = 'PR006';
    END IF;
    IF v_autor = p_id_usuario THEN
        RAISE EXCEPTION 'No puedes denunciar tu propio reporte' USING ERRCODE = 'PR008';
    END IF;

    IF (SELECT count(*) FROM denuncias d
         WHERE d.id_usuario = p_id_usuario AND d.creado_en > now() - interval '1 hour') >= 10 THEN
        RAISE EXCEPTION 'Demasiadas acciones en poco tiempo' USING ERRCODE = 'PR001';
    END IF;

    BEGIN
        INSERT INTO denuncias (id_reporte, id_usuario, motivo) VALUES (p_id_reporte, p_id_usuario, p_motivo);
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Ya denunciaste este reporte' USING ERRCODE = 'PR009';
    END;

    UPDATE reportes SET n_denuncias = (SELECT count(*) FROM denuncias d WHERE d.id_reporte = p_id_reporte)
     WHERE id_reporte = p_id_reporte RETURNING n_denuncias INTO v_n;
    RETURN v_n;
END;
$$;

-- ---------------------------------------------------------------------------
-- Fase 2: fotos. Errores nuevos: PR010 limite de fotos (429), PR011 no es tu reporte (403).
-- ---------------------------------------------------------------------------

-- Reserva una foto para un reporte propio (max. 3 por reporte, 10 por dia). El archivo se sube despues.
CREATE OR REPLACE FUNCTION foto_registrar(p_id_usuario INTEGER, p_id_reporte INTEGER, p_mime TEXT)
RETURNS TABLE (id_foto INTEGER, clave_objeto TEXT)
LANGUAGE plpgsql AS $$
DECLARE
    v_baneado BOOLEAN;
    v_autor   INTEGER;
    v_estado  TEXT;
    v_id      INTEGER;
    v_clave   TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(p_id_usuario);
    SELECT u.baneado INTO v_baneado FROM usuarios u WHERE u.id_usuario = p_id_usuario;
    IF NOT FOUND OR v_baneado THEN
        RAISE EXCEPTION 'Cuenta restringida' USING ERRCODE = 'PR005';
    END IF;
    SELECT r.id_usuario, r.estado INTO v_autor, v_estado FROM reportes r WHERE r.id_reporte = p_id_reporte;
    IF NOT FOUND OR v_estado = 'rechazado' THEN
        RAISE EXCEPTION 'Reporte no disponible' USING ERRCODE = 'PR006';
    END IF;
    IF v_autor IS DISTINCT FROM p_id_usuario THEN
        RAISE EXCEPTION 'Solo el autor puede adjuntar fotos' USING ERRCODE = 'PR011';
    END IF;
    IF (SELECT count(*) FROM fotos f WHERE f.id_reporte = p_id_reporte AND f.estado <> 'retirada') >= 3
       OR (SELECT count(*) FROM fotos f WHERE f.id_usuario = p_id_usuario AND f.creado_en > now() - interval '1 day') >= 10 THEN
        RAISE EXCEPTION 'Limite de fotos alcanzado' USING ERRCODE = 'PR010';
    END IF;
    v_clave := 'reportes/' || p_id_reporte || '/' || gen_random_uuid()::text
               || CASE p_mime WHEN 'image/webp' THEN '.webp' ELSE '.jpg' END;
    INSERT INTO fotos (id_reporte, id_usuario, clave_objeto, tipo_mime)
    VALUES (p_id_reporte, p_id_usuario, v_clave, p_mime)
    RETURNING fotos.id_foto INTO v_id;
    RETURN QUERY SELECT v_id, v_clave;
END;
$$;

-- Marca la foto como subida y validada (la API ya comprobo tamano y firma del archivo).
-- Devuelve el estado resultante: 'visible' (nivel >= 1) o 'pendiente' (nivel 0).
CREATE OR REPLACE FUNCTION foto_confirmar(p_id_usuario INTEGER, p_id_foto INTEGER, p_bytes INTEGER)
RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_nuevo TEXT;
BEGIN
    UPDATE fotos f
       SET bytes = p_bytes,
           estado = CASE WHEN nivel_reputacion((SELECT u.reputacion FROM usuarios u WHERE u.id_usuario = f.id_usuario)) >= 1
                         THEN 'visible' ELSE 'pendiente' END
     WHERE f.id_foto = p_id_foto AND f.id_usuario = p_id_usuario AND f.estado = 'subiendo'
    RETURNING f.estado INTO v_nuevo;
    IF v_nuevo IS NULL THEN
        RAISE EXCEPTION 'Foto no disponible' USING ERRCODE = 'PR006';
    END IF;
    RETURN v_nuevo;
END;
$$;

-- Descarta una foto cuya subida fallo o no es valida.
CREATE OR REPLACE FUNCTION foto_descartar(p_id_usuario INTEGER, p_id_foto INTEGER)
RETURNS VOID
LANGUAGE sql AS $$
    UPDATE fotos SET estado = 'retirada', nota = 'subida invalida'
     WHERE id_foto = p_id_foto AND id_usuario = p_id_usuario AND estado = 'subiendo';
$$;
