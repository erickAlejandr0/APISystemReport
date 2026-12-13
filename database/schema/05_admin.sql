-- Fase 2: funciones del panel de administracion. Devuelven JSON (TEXT) como el resto de la API.
-- La API solo las invoca tras comprobar el rol en la base (requiere_rol); aqui se vuelven a
-- validar las reglas que dependen de quien actua. Cada accion deja una fila en "auditoria".
-- Errores nuevos: PR012 no puedes modificarte a ti mismo (422), PR013 sin permiso (403).

CREATE OR REPLACE FUNCTION admin_resumen() RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'vigentes',          count(*) FILTER (WHERE estado IN ('activo', 'en_revision') AND expira_en > now()),
        'resueltos',         count(*) FILTER (WHERE estado = 'resuelto'),
        'rechazados',        count(*) FILTER (WHERE estado = 'rechazado'),
        'ultimas_24h',       count(*) FILTER (WHERE creado_en > now() - interval '1 day'),
        'denunciados',       count(*) FILTER (WHERE n_denuncias > 0 AND estado IN ('activo', 'en_revision') AND expira_en > now()),
        'fotos_pendientes',  (SELECT count(*) FROM fotos WHERE estado = 'pendiente'),
        'usuarios',          (SELECT count(*) FROM usuarios),
        'baneados',          (SELECT count(*) FROM usuarios WHERE baneado),
        'por_provincia',     COALESCE((SELECT jsonb_agg(jsonb_build_object('provincia', t.nombre, 'n', t.n) ORDER BY t.n DESC)
                                         FROM (SELECT p.nombre, count(*) AS n
                                                 FROM reportes r2 JOIN provincias p ON p.id_provincia = r2.id_provincia
                                                WHERE r2.estado IN ('activo', 'en_revision') AND r2.expira_en > now()
                                                GROUP BY p.nombre) t), '[]'::jsonb),
        'por_categoria',     COALESCE((SELECT jsonb_agg(jsonb_build_object('categoria', t.nombre, 'n', t.n) ORDER BY t.n DESC)
                                         FROM (SELECT c.nombre, count(*) AS n
                                                 FROM reportes r3 JOIN incidentes i ON i.id_incidente = r3.id_incidente
                                                 JOIN categorias c ON c.id_categoria = i.id_categoria
                                                WHERE r3.estado IN ('activo', 'en_revision') AND r3.expira_en > now()
                                                GROUP BY c.nombre) t), '[]'::jsonb)
    )::text
    FROM reportes;
$$;

-- p_estado: NULL = todos, 'vigente' = activos/en revision sin vencer, 'expirado' = vencidos (aunque aun
-- no se hayan marcado), o un estado exacto.
-- Orden: los mas denunciados primero, luego los mas recientes.
CREATE OR REPLACE FUNCTION admin_reportes(
    p_estado TEXT DEFAULT NULL, p_denunciados BOOLEAN DEFAULT false, p_q TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0
) RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'total', (SELECT count(*) FROM reportes r
                   LEFT JOIN usuarios u ON u.id_usuario = r.id_usuario
                   JOIN incidentes i ON i.id_incidente = r.id_incidente
                  WHERE (p_estado IS NULL
                         OR (p_estado = 'vigente' AND r.estado IN ('activo', 'en_revision') AND r.expira_en > now())
                         OR (p_estado = 'expirado' AND (r.estado = 'expirado' OR (r.estado IN ('activo', 'en_revision') AND r.expira_en <= now())))
                         OR (p_estado NOT IN ('vigente', 'expirado') AND r.estado = p_estado))
                    AND (NOT p_denunciados OR r.n_denuncias > 0)
                    AND (p_q IS NULL OR i.nombre ILIKE '%' || p_q || '%' OR u.correo ILIKE '%' || p_q || '%'
                         OR r.propiedades ->> 'descripcion' ILIKE '%' || p_q || '%')),
        'items', COALESCE(jsonb_agg(m.fila ORDER BY m.n_denuncias DESC, m.creado_en DESC), '[]'::jsonb)
    )::text
    FROM (
        SELECT r.n_denuncias, r.creado_en,
               jsonb_build_object(
                   'id_reporte', r.id_reporte, 'incidente', i.nombre, 'categoria', c.nombre,
                   'provincia', p.nombre, 'estado', r.estado,
                   'vencido', (r.estado IN ('activo', 'en_revision') AND r.expira_en <= now()),
                   'descripcion', r.propiedades ->> 'descripcion',
                   'creado_en', r.creado_en, 'expira_en', r.expira_en,
                   'confianza', r.confianza, 'votos_sigue', r.votos_sigue, 'votos_resuelto', r.votos_resuelto,
                   'n_denuncias', r.n_denuncias,
                   'n_fotos', (SELECT count(*) FROM fotos f WHERE f.id_reporte = r.id_reporte AND f.estado <> 'retirada'),
                   'autor', jsonb_build_object('id_usuario', u.id_usuario, 'nombre', u.nombre, 'correo', u.correo,
                                               'reputacion', u.reputacion, 'baneado', u.baneado),
                   'lon', ST_X(r.geom), 'lat', ST_Y(r.geom)) AS fila
          FROM reportes r
          JOIN incidentes i ON i.id_incidente = r.id_incidente
          JOIN categorias c ON c.id_categoria = i.id_categoria
          LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
          LEFT JOIN usuarios u ON u.id_usuario = r.id_usuario
         WHERE (p_estado IS NULL
                OR (p_estado = 'vigente' AND r.estado IN ('activo', 'en_revision') AND r.expira_en > now())
                OR (p_estado = 'expirado' AND (r.estado = 'expirado' OR (r.estado IN ('activo', 'en_revision') AND r.expira_en <= now())))
                         OR (p_estado NOT IN ('vigente', 'expirado') AND r.estado = p_estado))
           AND (NOT p_denunciados OR r.n_denuncias > 0)
           AND (p_q IS NULL OR i.nombre ILIKE '%' || p_q || '%' OR u.correo ILIKE '%' || p_q || '%'
                OR r.propiedades ->> 'descripcion' ILIKE '%' || p_q || '%')
         ORDER BY r.n_denuncias DESC, r.creado_en DESC
         LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0)
    ) m;
$$;

-- Ficha completa para moderar: historial CON notas y actor, denuncias y fotos (todas, de cualquier estado).
CREATE OR REPLACE FUNCTION admin_reporte_detalle(p_id_reporte INTEGER) RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'id_reporte', r.id_reporte, 'estado', r.estado, 'incidente', i.nombre, 'categoria', c.nombre,
        'provincia', p.nombre, 'descripcion', r.propiedades ->> 'descripcion',
        'creado_en', r.creado_en, 'expira_en', r.expira_en, 'confianza', r.confianza,
        'votos_sigue', r.votos_sigue, 'votos_resuelto', r.votos_resuelto, 'n_denuncias', r.n_denuncias,
        'lon', ST_X(r.geom), 'lat', ST_Y(r.geom),
        'autor', jsonb_build_object('id_usuario', u.id_usuario, 'nombre', u.nombre, 'apellido', u.apellido,
                                    'correo', u.correo, 'reputacion', u.reputacion, 'baneado', u.baneado),
        'historial', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'estado', h.estado_nuevo, 'origen', h.origen, 'nota', h.nota, 'creado_en', h.creado_en,
                        'actor', a.nombre) ORDER BY h.id_historial)
                      FROM reporte_estados h LEFT JOIN usuarios a ON a.id_usuario = h.id_actor
                     WHERE h.id_reporte = r.id_reporte), '[]'::jsonb),
        'denuncias', COALESCE((SELECT jsonb_agg(jsonb_build_object('motivo', d.motivo, 'creado_en', d.creado_en)
                                                ORDER BY d.creado_en DESC)
                                 FROM denuncias d WHERE d.id_reporte = r.id_reporte), '[]'::jsonb),
        'fotos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id_foto', f.id_foto, 'estado', f.estado,
                                                               'creado_en', f.creado_en) ORDER BY f.id_foto)
                             FROM fotos f WHERE f.id_reporte = r.id_reporte), '[]'::jsonb)
    )::text
    FROM reportes r
    JOIN incidentes i ON i.id_incidente = r.id_incidente
    JOIN categorias c ON c.id_categoria = i.id_categoria
    LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
    LEFT JOIN usuarios u ON u.id_usuario = r.id_usuario
    WHERE r.id_reporte = p_id_reporte;
$$;

-- Cambia el estado de un reporte como moderador: 'activo' (reabre con la vigencia completa),
-- 'resuelto' o 'rechazado' (lo retira del mapa y de la vista publica).
CREATE OR REPLACE FUNCTION admin_set_estado_reporte(p_actor INTEGER, p_id_reporte INTEGER, p_nuevo TEXT, p_nota TEXT DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_ant TEXT;
    v_ttl INTEGER;
BEGIN
    IF p_nuevo NOT IN ('activo', 'resuelto', 'rechazado') THEN
        RAISE EXCEPTION 'Estado invalido' USING ERRCODE = '22023';
    END IF;
    SELECT r.estado, i.ttl_horas INTO v_ant, v_ttl
      FROM reportes r JOIN incidentes i ON i.id_incidente = r.id_incidente
     WHERE r.id_reporte = p_id_reporte FOR UPDATE OF r;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Reporte no disponible' USING ERRCODE = 'PR006';
    END IF;

    PERFORM reporte_set_estado(p_id_reporte, p_nuevo, p_actor, 'moderador', p_nota);
    UPDATE reportes
       SET ronda = ronda + 1, votos_sigue = 0, votos_resuelto = 0,
           resuelto_en = CASE WHEN p_nuevo = 'resuelto' THEN now() ELSE NULL END,
           expira_en = CASE WHEN p_nuevo = 'activo' THEN now() + make_interval(hours => v_ttl) ELSE expira_en END
     WHERE id_reporte = p_id_reporte;

    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, 'reporte.estado', 'reporte', p_id_reporte::text,
            jsonb_build_object('de', v_ant, 'a', p_nuevo, 'nota', p_nota));
    RETURN p_nuevo;
END;
$$;

-- Fotos para moderar. p_estado: 'pendiente' (cola) | 'visible' | 'retirada' | NULL (todas menos 'subiendo').
CREATE OR REPLACE FUNCTION admin_fotos(p_estado TEXT DEFAULT 'pendiente', p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id_foto', f.id_foto, 'id_reporte', f.id_reporte, 'estado', f.estado, 'clave_objeto', f.clave_objeto,
               'creado_en', f.creado_en, 'incidente', i.nombre, 'nota', f.nota,
               'autor', jsonb_build_object('id_usuario', u.id_usuario, 'nombre', u.nombre,
                                           'reputacion', u.reputacion, 'baneado', u.baneado))
           ORDER BY f.creado_en), '[]'::jsonb)::text
    FROM (SELECT * FROM fotos
           WHERE (p_estado IS NULL AND estado <> 'subiendo') OR estado = p_estado
           ORDER BY creado_en
           LIMIT LEAST(GREATEST(p_limit, 1), 100) OFFSET GREATEST(p_offset, 0)) f
    JOIN reportes r ON r.id_reporte = f.id_reporte
    JOIN incidentes i ON i.id_incidente = r.id_incidente
    JOIN usuarios u ON u.id_usuario = f.id_usuario;
$$;

CREATE OR REPLACE FUNCTION admin_moderar_foto(p_actor INTEGER, p_id_foto INTEGER, p_accion TEXT, p_nota TEXT DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_ant   TEXT;
    v_nuevo TEXT;
BEGIN
    IF p_accion NOT IN ('aprobar', 'retirar') THEN
        RAISE EXCEPTION 'Accion invalida' USING ERRCODE = '22023';
    END IF;
    v_nuevo := CASE p_accion WHEN 'aprobar' THEN 'visible' ELSE 'retirada' END;
    SELECT estado INTO v_ant FROM fotos WHERE id_foto = p_id_foto FOR UPDATE;
    IF NOT FOUND OR v_ant = 'subiendo' THEN
        RAISE EXCEPTION 'Foto no disponible' USING ERRCODE = 'PR006';
    END IF;
    UPDATE fotos SET estado = v_nuevo, moderado_por = p_actor, moderado_en = now(), nota = COALESCE(p_nota, nota)
     WHERE id_foto = p_id_foto;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, 'foto.' || p_accion, 'foto', p_id_foto::text,
            jsonb_build_object('de', v_ant, 'a', v_nuevo, 'nota', p_nota));
    RETURN v_nuevo;
END;
$$;

CREATE OR REPLACE FUNCTION admin_usuarios(p_q TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id_usuario', u.id_usuario, 'nombre', u.nombre, 'apellido', u.apellido, 'correo', u.correo,
               'rol', u.rol, 'reputacion', u.reputacion, 'nivel', nivel_reputacion(u.reputacion),
               'baneado', u.baneado, 'creado_en', u.creado_en,
               'n_reportes', (SELECT count(*) FROM reportes r WHERE r.id_usuario = u.id_usuario),
               'n_rechazados', (SELECT count(*) FROM reportes r WHERE r.id_usuario = u.id_usuario AND r.estado = 'rechazado'),
               'n_denuncias_recibidas', (SELECT COALESCE(sum(r.n_denuncias), 0) FROM reportes r WHERE r.id_usuario = u.id_usuario))
           ORDER BY u.creado_en DESC), '[]'::jsonb)::text
    FROM (SELECT * FROM usuarios
           WHERE p_q IS NULL OR correo ILIKE '%' || p_q || '%' OR nombre ILIKE '%' || p_q || '%'
                 OR apellido ILIKE '%' || p_q || '%'
           ORDER BY creado_en DESC
           LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0)) u;
$$;

-- Cambia el rol y/o el baneo de un usuario (NULL = sin cambio). Reglas:
--   nadie se modifica a si mismo (PR012); solo un admin cambia roles y toca a otros admins (PR013);
--   un moderador solo puede banear/desbanear ciudadanos.
CREATE OR REPLACE FUNCTION admin_set_usuario(p_actor INTEGER, p_id_usuario INTEGER, p_rol TEXT DEFAULT NULL, p_baneado BOOLEAN DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_rol_actor TEXT;
    v_rol_ant   TEXT;
    v_ban_ant   BOOLEAN;
BEGIN
    IF p_rol IS NOT NULL AND p_rol NOT IN ('ciudadano', 'moderador', 'admin') THEN
        RAISE EXCEPTION 'Rol invalido' USING ERRCODE = '22023';
    END IF;
    IF p_actor = p_id_usuario THEN
        RAISE EXCEPTION 'No puedes modificar tu propia cuenta' USING ERRCODE = 'PR012';
    END IF;
    SELECT rol INTO v_rol_actor FROM usuarios WHERE id_usuario = p_actor;
    SELECT rol, baneado INTO v_rol_ant, v_ban_ant FROM usuarios WHERE id_usuario = p_id_usuario FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Usuario inexistente' USING ERRCODE = 'PR006';
    END IF;
    IF v_rol_actor IS DISTINCT FROM 'admin' AND (p_rol IS NOT NULL OR v_rol_ant <> 'ciudadano') THEN
        RAISE EXCEPTION 'Sin permiso' USING ERRCODE = 'PR013';
    END IF;

    UPDATE usuarios SET rol = COALESCE(p_rol, rol), baneado = COALESCE(p_baneado, baneado)
     WHERE id_usuario = p_id_usuario;
    INSERT INTO auditoria (id_actor, accion, entidad, id_entidad, detalle)
    VALUES (p_actor, 'usuario.editar', 'usuario', p_id_usuario::text,
            jsonb_build_object('rol_de', v_rol_ant, 'rol_a', COALESCE(p_rol, v_rol_ant),
                               'baneado_de', v_ban_ant, 'baneado_a', COALESCE(p_baneado, v_ban_ant)));
    RETURN (SELECT jsonb_build_object('id_usuario', id_usuario, 'rol', rol, 'baneado', baneado)::text
              FROM usuarios WHERE id_usuario = p_id_usuario);
END;
$$;

CREATE OR REPLACE FUNCTION admin_auditoria(p_limit INTEGER DEFAULT 100, p_offset INTEGER DEFAULT 0)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id_auditoria', a.id_auditoria, 'actor', u.nombre, 'actor_correo', u.correo, 'accion', a.accion,
               'entidad', a.entidad, 'id_entidad', a.id_entidad, 'detalle', a.detalle, 'creado_en', a.creado_en)
           ORDER BY a.id_auditoria DESC), '[]'::jsonb)::text
    FROM (SELECT * FROM auditoria ORDER BY id_auditoria DESC
           LIMIT LEAST(GREATEST(p_limit, 1), 500) OFFSET GREATEST(p_offset, 0)) a
    LEFT JOIN usuarios u ON u.id_usuario = a.id_actor;
$$;
