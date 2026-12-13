-- Fase 3: mantenimiento periodico, ruteo a instituciones y cola de envios (outbox con reintentos).
-- Lo invoca la API desde POST /internal/mantenimiento (Cloud Scheduler, ~cada 60 min) y los botones del admin.

-- Marca como 'expirado' los reportes cuya vigencia vencio (deja constancia en el historial).
CREATE OR REPLACE FUNCTION expirar_reportes(p_limit INTEGER DEFAULT 500) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_id INTEGER;
    v_n  INTEGER := 0;
BEGIN
    FOR v_id IN
        SELECT id_reporte FROM reportes
         WHERE estado IN ('activo', 'en_revision') AND expira_en <= now()
         ORDER BY expira_en LIMIT p_limit FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM reporte_set_estado(v_id, 'expirado', NULL, 'sistema', 'vigencia vencida');
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END;
$$;

-- Encola un envio por cada (reporte vigente, institucion) que cumpla alguna regla activa. Idempotente.
CREATE OR REPLACE FUNCTION rutear_pendientes() RETURNS INTEGER
LANGUAGE sql AS $$
    WITH ins AS (
        INSERT INTO envios (id_reporte, id_institucion)
        SELECT DISTINCT r.id_reporte, i.id_institucion
          FROM reportes r
          JOIN incidentes inc ON inc.id_incidente = r.id_incidente
          JOIN reglas_ruteo g ON g.activo
               AND (g.id_categoria IS NULL OR g.id_categoria = inc.id_categoria)
               AND (g.id_provincia IS NULL OR g.id_provincia = r.id_provincia)
               AND r.confianza >= g.min_confianza
          JOIN instituciones i ON i.id_institucion = g.id_institucion AND i.activo
         WHERE r.estado IN ('activo', 'en_revision') AND r.expira_en > now()
        ON CONFLICT (id_reporte, id_institucion) DO NOTHING
        RETURNING 1
    )
    SELECT count(*)::integer FROM ins;
$$;

-- Fotos cuya subida nunca se confirmo (mas de 1 h): se retiran y se devuelve su clave para borrar el objeto.
CREATE OR REPLACE FUNCTION fotos_abandonadas_reclamar() RETURNS TABLE (clave_objeto TEXT)
LANGUAGE sql AS $$
    UPDATE fotos SET estado = 'retirada', nota = 'subida abandonada'
     WHERE estado = 'subiendo' AND creado_en < now() - interval '1 hour'
    RETURNING fotos.clave_objeto;
$$;

-- Tareas de base de datos del mantenimiento. Devuelve un resumen JSON.
CREATE OR REPLACE FUNCTION mantenimiento_db() RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_exp INTEGER;
    v_rut INTEGER;
    v_rie INTEGER;
BEGIN
    v_exp := expirar_reportes();
    v_rut := rutear_pendientes();
    v_rie := refrescar_riesgo();   -- Fase 4 (07_prediccion.sql): recalcula la vista de riesgo
    RETURN jsonb_build_object('expirados', v_exp, 'encolados', v_rut, 'celdas_riesgo', v_rie)::text;
END;
$$;

-- Reserva hasta p_limit envios vencidos para despacharlos (SKIP LOCKED: dos instancias no toman el mismo).
-- La reserva mueve proximo_intento 10 min adelante: si la instancia muere, se reintenta sola despues.
-- Antes cancela los que ya no tienen sentido (reporte no vigente o institucion desactivada).
CREATE OR REPLACE FUNCTION envios_reclamar(p_limit INTEGER DEFAULT 20)
RETURNS TABLE (id_envio INTEGER, intentos INTEGER, canal TEXT, destino TEXT, secreto TEXT,
               institucion TEXT, carga JSONB)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE envios e
       SET estado = 'cancelado', ultimo_error = 'ya no aplica (reporte no vigente o institucion inactiva)'
      FROM reportes r, instituciones i
     WHERE e.estado = 'pendiente' AND r.id_reporte = e.id_reporte AND i.id_institucion = e.id_institucion
       AND (r.estado NOT IN ('activo', 'en_revision') OR NOT i.activo);

    RETURN QUERY
    WITH c AS (
        SELECT e.id_envio FROM envios e
         WHERE e.estado = 'pendiente' AND e.proximo_intento <= now()
         ORDER BY e.proximo_intento LIMIT LEAST(GREATEST(p_limit, 1), 100)
         FOR UPDATE SKIP LOCKED
    ), u AS (
        UPDATE envios e SET proximo_intento = now() + interval '10 minutes'
          FROM c WHERE e.id_envio = c.id_envio
        RETURNING e.id_envio, e.intentos, e.id_reporte, e.id_institucion
    )
    SELECT u.id_envio, u.intentos, i.canal, i.destino, i.secreto, i.nombre,
           jsonb_build_object(
               'id_reporte', r.id_reporte, 'incidente', inc.nombre, 'categoria', cat.nombre,
               'provincia', p.nombre, 'descripcion', r.propiedades ->> 'descripcion',
               'lon', ST_X(r.geom), 'lat', ST_Y(r.geom), 'confianza', r.confianza,
               'creado_en', r.creado_en, 'expira_en', r.expira_en)
      FROM u
      JOIN instituciones i ON i.id_institucion = u.id_institucion
      JOIN reportes r ON r.id_reporte = u.id_reporte
      JOIN incidentes inc ON inc.id_incidente = r.id_incidente
      JOIN categorias cat ON cat.id_categoria = inc.id_categoria
      LEFT JOIN provincias p ON p.id_provincia = r.id_provincia;
END;
$$;

-- Registra el resultado de un intento. Fallo: espera 5, 10, 20, 40 min... y tras 6 intentos queda 'fallido'
-- (un admin puede reintentarlo desde el panel).
CREATE OR REPLACE FUNCTION envio_resultado(p_id_envio INTEGER, p_ok BOOLEAN, p_error TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE sql AS $$
    UPDATE envios
       SET intentos = intentos + 1,
           estado = CASE WHEN p_ok THEN 'enviado' WHEN intentos + 1 >= 6 THEN 'fallido' ELSE 'pendiente' END,
           enviado_en = CASE WHEN p_ok THEN now() ELSE enviado_en END,
           ultimo_error = CASE WHEN p_ok THEN NULL ELSE left(COALESCE(p_error, 'error'), 300) END,
           proximo_intento = CASE WHEN p_ok THEN proximo_intento
                                  ELSE now() + interval '5 minutes' * power(2, intentos) END
     WHERE id_envio = p_id_envio AND estado = 'pendiente';
$$;

-- ---------------------------------------------------------------------------
-- Administracion de instituciones, reglas y envios (solo rol admin; cada accion queda en auditoria).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_instituciones() RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'instituciones', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id_institucion', i.id_institucion, 'nombre', i.nombre, 'canal', i.canal, 'destino', i.destino,
            'tiene_secreto', i.secreto IS NOT NULL, 'activo', i.activo,
            'pendientes', (SELECT count(*) FROM envios e WHERE e.id_institucion = i.id_institucion AND e.estado = 'pendiente'),
            'enviados',   (SELECT count(*) FROM envios e WHERE e.id_institucion = i.id_institucion AND e.estado = 'enviado'),
            'fallidos',   (SELECT count(*) FROM envios e WHERE e.id_institucion = i.id_institucion AND e.estado = 'fallido'),
            'reglas', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                         'id_regla', g.id_regla, 'id_categoria', g.id_categoria, 'categoria', c.nombre,
                         'id_provincia', g.id_provincia, 'provincia', p.nombre,
                         'min_confianza', g.min_confianza, 'activo', g.activo) ORDER BY g.id_regla)
                       FROM reglas_ruteo g
                       LEFT JOIN categorias c ON c.id_categoria = g.id_categoria
                       LEFT JOIN provincias p ON p.id_provincia = g.id_provincia
                      WHERE g.id_institucion = i.id_institucion), '[]'::jsonb)
        ) ORDER BY i.nombre) FROM instituciones i), '[]'::jsonb),
        -- catalogos para armar reglas en el panel
        'categorias', COALESCE((SELECT jsonb_agg(jsonb_build_object('id_categoria', id_categoria, 'nombre', nombre) ORDER BY nombre)
                                  FROM categorias), '[]'::jsonb),
        'provincias', COALESCE((SELECT jsonb_agg(jsonb_build_object('id_provincia', id_provincia, 'nombre', nombre) ORDER BY nombre)
                                  FROM provincias), '[]'::jsonb)
    )::text;
$$;

-- p_id NULL crea; si no, edita. p_secreto: NULL = sin cambio, '' = quitar.
CREATE OR REPLACE FUNCTION admin_guardar_institucion(
    p_actor INTEGER, p_id INTEGER, p_nombre TEXT, p_canal TEXT, p_destino TEXT, p_secreto TEXT, p_activo BOOLEAN
) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_id INTEGER;
BEGIN
    IF p_canal NOT IN ('webhook', 'correo') THEN
        RAISE EXCEPTION 'Canal invalido' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO instituciones (nombre, canal, destino, secreto, activo)
        VALUES (trim(p_nombre), p_canal, trim(p_destino), NULLIF(p_secreto, ''), COALESCE(p_activo, true))
        RETURNING id_institucion INTO v_id;
    ELSE
        UPDATE instituciones
           SET nombre = trim(p_nombre), canal = p_canal, destino = trim(p_destino),
               secreto = CASE WHEN p_secreto IS NULL THEN secreto ELSE NULLIF(p_secreto, '') END,
               activo = COALESCE(p_activo, activo)
         WHERE id_institucion = p_id
        RETURNING id_institucion INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'Institucion inexistente' USING ERRCODE = 'PR006';
        END IF;
    END IF;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, CASE WHEN p_id IS NULL THEN 'institucion.crear' ELSE 'institucion.editar' END,
            'institucion', v_id::text,
            jsonb_build_object('nombre', trim(p_nombre), 'canal', p_canal, 'activo', p_activo,
                               'secreto_cambiado', p_secreto IS NOT NULL));
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_guardar_regla(
    p_actor INTEGER, p_id_regla INTEGER, p_id_institucion INTEGER, p_id_categoria INTEGER,
    p_id_provincia INTEGER, p_min_confianza INTEGER, p_activo BOOLEAN
) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_id INTEGER;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM instituciones WHERE id_institucion = p_id_institucion) THEN
        RAISE EXCEPTION 'Institucion inexistente' USING ERRCODE = 'PR006';
    END IF;
    IF p_min_confianza NOT BETWEEN 0 AND 100 THEN
        RAISE EXCEPTION 'Confianza invalida' USING ERRCODE = '22023';
    END IF;
    IF p_id_regla IS NULL THEN
        INSERT INTO reglas_ruteo (id_institucion, id_categoria, id_provincia, min_confianza, activo)
        VALUES (p_id_institucion, p_id_categoria, p_id_provincia, p_min_confianza, COALESCE(p_activo, true))
        RETURNING id_regla INTO v_id;
    ELSE
        UPDATE reglas_ruteo
           SET id_categoria = p_id_categoria, id_provincia = p_id_provincia,
               min_confianza = p_min_confianza, activo = COALESCE(p_activo, activo)
         WHERE id_regla = p_id_regla AND id_institucion = p_id_institucion
        RETURNING id_regla INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'Regla inexistente' USING ERRCODE = 'PR006';
        END IF;
    END IF;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, CASE WHEN p_id_regla IS NULL THEN 'regla.crear' ELSE 'regla.editar' END, 'regla', v_id::text,
            jsonb_build_object('id_institucion', p_id_institucion, 'id_categoria', p_id_categoria,
                               'id_provincia', p_id_provincia, 'min_confianza', p_min_confianza, 'activo', p_activo));
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_borrar_regla(p_actor INTEGER, p_id_regla INTEGER) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM reglas_ruteo WHERE id_regla = p_id_regla;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Regla inexistente' USING ERRCODE = 'PR006';
    END IF;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad) VALUES (p_actor, 'regla.borrar', 'regla', p_id_regla::text);
END;
$$;

-- p_estado: NULL = todos.
CREATE OR REPLACE FUNCTION admin_envios(p_estado TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id_envio', e.id_envio, 'id_reporte', e.id_reporte, 'incidente', inc.nombre,
        'institucion', i.nombre, 'canal', i.canal, 'estado', e.estado, 'intentos', e.intentos,
        'proximo_intento', e.proximo_intento, 'ultimo_error', e.ultimo_error,
        'creado_en', e.creado_en, 'enviado_en', e.enviado_en) ORDER BY e.creado_en DESC, e.id_envio DESC), '[]'::jsonb)::text
    FROM (SELECT * FROM envios WHERE p_estado IS NULL OR estado = p_estado
           ORDER BY creado_en DESC, id_envio DESC
           LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0)) e
    JOIN instituciones i ON i.id_institucion = e.id_institucion
    JOIN reportes r ON r.id_reporte = e.id_reporte
    JOIN incidentes inc ON inc.id_incidente = r.id_incidente;
$$;

-- accion: 'reintentar' (fallido/cancelado/pendiente -> pendiente ya, intentos a 0) o 'cancelar' (pendiente -> cancelado).
CREATE OR REPLACE FUNCTION admin_accion_envio(p_actor INTEGER, p_id_envio INTEGER, p_accion TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_ant   TEXT;
    v_nuevo TEXT;
BEGIN
    IF p_accion NOT IN ('reintentar', 'cancelar') THEN
        RAISE EXCEPTION 'Accion invalida' USING ERRCODE = '22023';
    END IF;
    SELECT estado INTO v_ant FROM envios WHERE id_envio = p_id_envio FOR UPDATE;
    IF NOT FOUND OR v_ant = 'enviado' THEN
        RAISE EXCEPTION 'Envio no disponible' USING ERRCODE = 'PR006';
    END IF;
    IF p_accion = 'reintentar' THEN
        UPDATE envios SET estado = 'pendiente', intentos = 0, proximo_intento = now(), ultimo_error = NULL
         WHERE id_envio = p_id_envio;
        v_nuevo := 'pendiente';
    ELSE
        UPDATE envios SET estado = 'cancelado', ultimo_error = 'cancelado por un administrador'
         WHERE id_envio = p_id_envio;
        v_nuevo := 'cancelado';
    END IF;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, 'envio.' || p_accion, 'envio', p_id_envio::text, jsonb_build_object('de', v_ant, 'a', v_nuevo));
    RETURN v_nuevo;
END;
$$;
