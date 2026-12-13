-- Cada vista devuelve UNA fila con la columna "geojson" (FeatureCollection),
-- que es lo que lee backend/app/routers/capas.py.

CREATE OR REPLACE VIEW v_provincias_geojson AS
SELECT jsonb_build_object(
    'type', 'FeatureCollection',
    'features', COALESCE(jsonb_agg(jsonb_build_object(
        'type', 'Feature',
        'id', p.id_provincia,
        'properties', jsonb_build_object(
            'id_provincia', p.id_provincia, 'codigo', p.codigo, 'nombre', p.nombre),
        'geometry', ST_AsGeoJSON(p.geom, 4)::jsonb
    )), '[]'::jsonb)
)::text AS geojson
FROM provincias p;

CREATE OR REPLACE VIEW vista_reportes_geojson AS
SELECT jsonb_build_object(
    'type', 'FeatureCollection',
    'features', COALESCE(jsonb_agg(jsonb_build_object(
        'type', 'Feature',
        'id', r.id_reporte,
        'properties', r.propiedades || jsonb_build_object(
            'id_reporte', r.id_reporte,
            'id_incidente', r.id_incidente,
            'incidente', i.nombre,
            'categoria', c.nombre,
            'provincia', p.nombre,
            'creado_en', r.creado_en),
        'geometry', ST_AsGeoJSON(r.geom, 6)::jsonb
    ) ORDER BY r.id_reporte), '[]'::jsonb)
)::text AS geojson
FROM reportes r
JOIN incidentes i ON i.id_incidente = r.id_incidente
JOIN categorias c ON c.id_categoria = i.id_categoria
LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
WHERE r.estado IN ('activo', 'en_revision') AND r.expira_en > now();

-- Reportes para el mapa. Sin p_since: los vigentes (activos o en revision y no vencidos), los ultimos p_limit.
-- Con p_since: todo lo que CAMBIO despues de ese instante, incluidos los que dejaron de estar vigentes
-- (resueltos, rechazados), para que el cliente los retire. No expone al autor ni las denuncias.
CREATE OR REPLACE FUNCTION reportes_geojson(p_since TIMESTAMPTZ DEFAULT NULL, p_limit INTEGER DEFAULT 2000)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(jsonb_agg(f.feature ORDER BY f.id), '[]'::jsonb)
    )::text
    FROM (
        SELECT r.id_reporte AS id,
               jsonb_build_object(
                   'type', 'Feature',
                   'id', r.id_reporte,
                   'properties', r.propiedades || jsonb_build_object(
                       'id_reporte', r.id_reporte,
                       'id_incidente', r.id_incidente,
                       'incidente', i.nombre,
                       'categoria', c.nombre,
                       'provincia', p.nombre,
                       'estado', r.estado,
                       'creado_en', r.creado_en,
                       'actualizado_en', r.actualizado_en,
                       'expira_en', r.expira_en,
                       'votos_sigue', r.votos_sigue,
                       'votos_resuelto', r.votos_resuelto,
                       'confianza', r.confianza),
                   'geometry', ST_AsGeoJSON(r.geom, 6)::jsonb) AS feature
        FROM reportes r
        JOIN incidentes i ON i.id_incidente = r.id_incidente
        JOIN categorias c ON c.id_categoria = i.id_categoria
        LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
        WHERE CASE WHEN p_since IS NULL
                   THEN r.estado IN ('activo', 'en_revision') AND r.expira_en > now()
                   ELSE r.actualizado_en > p_since END
        ORDER BY r.actualizado_en DESC, r.id_reporte DESC
        LIMIT LEAST(GREATEST(p_limit, 1), 5000)
    ) f;
$$;

-- Detalle publico de un reporte (JSON). p_id_usuario es opcional: si viene, indica si es suyo y su voto.
-- La linea de tiempo omite las notas internas y quien actuo. NULL si no existe o fue rechazado.
CREATE OR REPLACE FUNCTION reporte_detalle(p_id_reporte INTEGER, p_id_usuario INTEGER DEFAULT NULL)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'id_reporte', r.id_reporte,
        'estado', r.estado,
        'incidente', i.nombre,
        'categoria', c.nombre,
        'provincia', p.nombre,
        'descripcion', r.propiedades ->> 'descripcion',
        'creado_en', r.creado_en,
        'expira_en', r.expira_en,
        'votos_sigue', r.votos_sigue,
        'votos_resuelto', r.votos_resuelto,
        'confianza', r.confianza,
        'es_mio', (p_id_usuario IS NOT NULL AND r.id_usuario = p_id_usuario),
        'lon', ST_X(r.geom),
        'lat', ST_Y(r.geom),
        'derivado_a', COALESCE((SELECT jsonb_agg(ins.nombre ORDER BY e.enviado_en)
                                  FROM envios e JOIN instituciones ins ON ins.id_institucion = e.id_institucion
                                 WHERE e.id_reporte = r.id_reporte AND e.estado = 'enviado'), '[]'::jsonb),
        'fotos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id_foto', f.id_foto, 'estado', f.estado) ORDER BY f.id_foto)
                            FROM fotos f
                           WHERE f.id_reporte = r.id_reporte
                             AND (f.estado = 'visible'
                                  OR (f.estado = 'pendiente' AND f.id_usuario = p_id_usuario))),
                         '[]'::jsonb),
        'mi_voto', (SELECT cf.tipo FROM confirmaciones cf
                     WHERE cf.id_reporte = r.id_reporte AND cf.ronda = r.ronda AND cf.id_usuario = p_id_usuario),
        'historial', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                    'estado', h.estado_nuevo, 'origen', h.origen, 'creado_en', h.creado_en)
                                    ORDER BY h.id_historial)
                                 FROM reporte_estados h WHERE h.id_reporte = r.id_reporte), '[]'::jsonb)
    )::text
    FROM reportes r
    JOIN incidentes i ON i.id_incidente = r.id_incidente
    JOIN categorias c ON c.id_categoria = i.id_categoria
    LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
    WHERE r.id_reporte = p_id_reporte AND r.estado <> 'rechazado';
$$;

-- Reportes del usuario (los 50 mas recientes) con su estado, para dar seguimiento.
CREATE OR REPLACE FUNCTION mis_reportes(p_id_usuario INTEGER)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(m.fila ORDER BY m.creado_en DESC), '[]'::jsonb)::text
    FROM (
        SELECT r.creado_en,
               jsonb_build_object(
                   'id_reporte', r.id_reporte,
                   'incidente', i.nombre,
                   'categoria', c.nombre,
                   'provincia', p.nombre,
                   'estado', CASE WHEN r.estado IN ('activo', 'en_revision') AND r.expira_en <= now()
                                  THEN 'expirado' ELSE r.estado END,
                   'creado_en', r.creado_en,
                   'expira_en', r.expira_en,
                   'votos_sigue', r.votos_sigue,
                   'votos_resuelto', r.votos_resuelto,
                   'confianza', r.confianza,
                   'lon', ST_X(r.geom),
                   'lat', ST_Y(r.geom)) AS fila
        FROM reportes r
        JOIN incidentes i ON i.id_incidente = r.id_incidente
        JOIN categorias c ON c.id_categoria = i.id_categoria
        LEFT JOIN provincias p ON p.id_provincia = r.id_provincia
        WHERE r.id_usuario = p_id_usuario
        ORDER BY r.creado_en DESC
        LIMIT 50
    ) m;
$$;
