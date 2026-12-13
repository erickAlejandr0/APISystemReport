-- Fase 4: prediccion de zonas de riesgo, solo con SQL/PostGIS (sin servicios externos).
--
-- Modelo (simple y explicable):
--   * El mapa se divide en celdas de 0.01 grados (~1.1 km).
--   * Cada reporte aporta a su celda un peso que decae a la mitad cada 30 dias (vida media) y que crece con
--     su confianza (0.5 a 1.0). Cuentan tambien los resueltos y vencidos: una zona con historial es zona de riesgo.
--   * El indice de riesgo es 100 * (1 - exp(-puntaje / 3)): 0 sin historial, ~63 con 3 reportes recientes
--     confiables, satura en 100.
--   * La vista materializada riesgo_celdas guarda el puntaje por (celda, categoria); la refresca el mantenimiento.
--   * Focos: ST_ClusterDBSCAN sobre los reportes de los ultimos 90 dias (eps 0.01 grados, minimo 3 puntos).
--   * El "backtest" mide si el modelo habria acertado: usa solo datos de hace 30 dias y comprueba si las celdas mejor
--     puntuadas recibieron reportes despues, frente a la tasa base de todas las celdas con historial.

-- Puntaje por celda y categoria con los datos hasta p_corte.
CREATE OR REPLACE FUNCTION riesgo_calcular(p_corte TIMESTAMPTZ DEFAULT now(), p_vida_media_dias DOUBLE PRECISION DEFAULT 30)
RETURNS TABLE (celda_x INTEGER, celda_y INTEGER, id_categoria INTEGER, n_reportes INTEGER, n_recientes INTEGER,
               puntaje DOUBLE PRECISION, ultimo_reporte TIMESTAMPTZ)
LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$   -- el REFRESH de la vista usa un search_path restringido
    SELECT round(ST_X(r.geom) / 0.01)::integer, round(ST_Y(r.geom) / 0.01)::integer, i.id_categoria,
           count(*)::integer,
           (count(*) FILTER (WHERE r.creado_en >= p_corte - interval '30 days'))::integer,
           sum(power(0.5, extract(epoch FROM p_corte - r.creado_en) / 86400.0 / p_vida_media_dias)
               * (0.5 + r.confianza / 200.0))::double precision,
           max(r.creado_en)
      FROM reportes r
      JOIN incidentes i ON i.id_incidente = r.id_incidente
     WHERE r.estado <> 'rechazado' AND r.creado_en <= p_corte
     GROUP BY 1, 2, 3;
$$;

CREATE OR REPLACE FUNCTION riesgo_indice(p_puntaje DOUBLE PRECISION) RETURNS INTEGER
LANGUAGE sql IMMUTABLE AS $$
    SELECT round(100 * (1 - exp(-GREATEST(COALESCE(p_puntaje, 0), 0) / 3.0)))::integer;
$$;

CREATE OR REPLACE FUNCTION riesgo_nivel(p_indice INTEGER) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_indice >= 67 THEN 'alto' WHEN p_indice >= 34 THEN 'medio' ELSE 'bajo' END;
$$;

CREATE MATERIALIZED VIEW IF NOT EXISTS riesgo_celdas AS
    SELECT c.*, now() AS calculado_en FROM riesgo_calcular(now()) c;
CREATE UNIQUE INDEX IF NOT EXISTS riesgo_celdas_uk ON riesgo_celdas (celda_x, celda_y, id_categoria);

-- Recalcula la vista; devuelve cuantas filas (celda x categoria) quedaron.
CREATE OR REPLACE FUNCTION refrescar_riesgo() RETURNS INTEGER
LANGUAGE plpgsql AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY riesgo_celdas;
    RETURN (SELECT count(*) FROM riesgo_celdas)::integer;
END;
$$;

-- Capa publica: celdas con riesgo >= p_min como poligonos GeoJSON. p_categoria = nombre de la categoria (NULL = todas).
-- Solo agregados por celda: ningun dato de autores ni de reportes individuales.
CREATE OR REPLACE FUNCTION riesgo_geojson(p_categoria TEXT DEFAULT NULL, p_min INTEGER DEFAULT 15, p_limit INTEGER DEFAULT 2000)
RETURNS TEXT
LANGUAGE sql STABLE AS $$
    WITH c AS (
        SELECT v.celda_x, v.celda_y, sum(v.n_reportes) AS n, sum(v.n_recientes) AS rec, sum(v.puntaje) AS pts
          FROM riesgo_celdas v
          LEFT JOIN categorias cat ON cat.id_categoria = v.id_categoria
         WHERE p_categoria IS NULL OR cat.nombre = p_categoria
         GROUP BY v.celda_x, v.celda_y
    ), k AS (
        SELECT c.*, riesgo_indice(pts) AS riesgo FROM c
    ), top AS (
        SELECT * FROM k WHERE riesgo >= GREATEST(p_min, 1)
         ORDER BY riesgo DESC, n DESC LIMIT LEAST(GREATEST(p_limit, 1), 5000)
    )
    SELECT jsonb_build_object(
        'type', 'FeatureCollection',
        'generado_en', (SELECT max(calculado_en) FROM riesgo_celdas),
        'features', COALESCE(jsonb_agg(jsonb_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_MakeEnvelope(
                  celda_x * 0.01 - 0.005, celda_y * 0.01 - 0.005, celda_x * 0.01 + 0.005, celda_y * 0.01 + 0.005, 4326), 5)::jsonb,
            'properties', jsonb_build_object('riesgo', riesgo, 'nivel', riesgo_nivel(riesgo),
                                             'reportes', n, 'recientes', rec))), '[]'::jsonb)
    )::text
    FROM top;
$$;

-- ---------------------------------------------------------------------------
-- Panel de administracion (moderador y admin). Cada pieza devuelve JSON.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pred_top_celdas(p_categoria TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 10) RETURNS JSONB
LANGUAGE sql STABLE AS $$
    WITH c AS (
        SELECT v.celda_x, v.celda_y, sum(v.n_reportes) AS n, sum(v.n_recientes) AS rec,
               sum(v.puntaje) AS pts, max(v.ultimo_reporte) AS ultimo,
               (array_agg(cat.nombre ORDER BY v.puntaje DESC))[1] AS categoria_top
          FROM riesgo_celdas v
          JOIN categorias cat ON cat.id_categoria = v.id_categoria
         WHERE p_categoria IS NULL OR cat.nombre = p_categoria
         GROUP BY v.celda_x, v.celda_y
    ), t AS (
        SELECT c.*, riesgo_indice(pts) AS riesgo FROM c ORDER BY riesgo DESC, n DESC LIMIT LEAST(GREATEST(p_limit, 1), 50)
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'lon', round((celda_x * 0.01)::numeric, 3), 'lat', round((celda_y * 0.01)::numeric, 3),
        'riesgo', riesgo, 'nivel', riesgo_nivel(riesgo), 'reportes', n, 'recientes', rec,
        'categoria_top', categoria_top, 'ultimo_reporte', ultimo,
        'provincia', (SELECT p.nombre FROM provincias p
                       WHERE ST_Intersects(p.geom, ST_SetSRID(ST_MakePoint(celda_x * 0.01, celda_y * 0.01), 4326)) LIMIT 1)
    ) ORDER BY riesgo DESC, n DESC), '[]'::jsonb)
    FROM t;
$$;

-- Focos de actividad (DBSCAN) de los ultimos 90 dias y su tendencia semanal.
CREATE OR REPLACE FUNCTION pred_focos(p_categoria TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE sql STABLE AS $$
    WITH pts AS (
        SELECT r.geom, r.creado_en, cat.nombre AS categoria,
               ST_ClusterDBSCAN(r.geom, eps := 0.01, minpoints := 3) OVER () AS cid
          FROM reportes r
          JOIN incidentes i ON i.id_incidente = r.id_incidente
          JOIN categorias cat ON cat.id_categoria = i.id_categoria
         WHERE r.estado <> 'rechazado' AND r.creado_en >= now() - interval '90 days'
           AND (p_categoria IS NULL OR cat.nombre = p_categoria)
    ), f AS (
        SELECT cid, count(*) AS n,
               ST_Centroid(ST_Collect(geom)) AS centro,
               count(*) FILTER (WHERE creado_en >= now() - interval '7 days') AS ult7,
               count(*) FILTER (WHERE creado_en < now() - interval '7 days' AND creado_en >= now() - interval '14 days') AS prev7,
               mode() WITHIN GROUP (ORDER BY categoria) AS categoria_top,
               max(creado_en) AS ultimo
          FROM pts WHERE cid IS NOT NULL GROUP BY cid ORDER BY count(*) DESC LIMIT 10
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'lon', round(ST_X(centro)::numeric, 4), 'lat', round(ST_Y(centro)::numeric, 4),
        'reportes', n, 'ultimos_7d', ult7, 'previos_7d', prev7,
        'tendencia', CASE WHEN ult7 > prev7 THEN 'sube' WHEN ult7 < prev7 THEN 'baja' ELSE 'estable' END,
        'categoria_top', categoria_top, 'ultimo_reporte', ultimo,
        'provincia', (SELECT p.nombre FROM provincias p WHERE ST_Intersects(p.geom, centro) LIMIT 1)
    ) ORDER BY n DESC), '[]'::jsonb)
    FROM f;
$$;

-- Cuando ocurren los reportes (hora de Panama): 24 valores por hora y 7 por dia (lunes = 1), ultimos 180 dias.
CREATE OR REPLACE FUNCTION pred_patrones(p_categoria TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE sql STABLE AS $$
    WITH b AS (
        SELECT extract(hour FROM r.creado_en AT TIME ZONE 'America/Panama')::integer AS h,
               extract(isodow FROM r.creado_en AT TIME ZONE 'America/Panama')::integer AS d
          FROM reportes r
          JOIN incidentes i ON i.id_incidente = r.id_incidente
          JOIN categorias cat ON cat.id_categoria = i.id_categoria
         WHERE r.estado <> 'rechazado' AND r.creado_en >= now() - interval '180 days'
           AND (p_categoria IS NULL OR cat.nombre = p_categoria)
    )
    SELECT jsonb_build_object(
        'por_hora', (SELECT jsonb_agg((SELECT count(*) FROM b WHERE b.h = g) ORDER BY g) FROM generate_series(0, 23) g),
        'por_dia',  (SELECT jsonb_agg((SELECT count(*) FROM b WHERE b.d = g) ORDER BY g) FROM generate_series(1, 7) g),
        'total',    (SELECT count(*) FROM b));
$$;

-- Retroprueba: con los datos de hace p_dias, las 20 celdas de mayor riesgo, ¿recibieron reportes despues?
CREATE OR REPLACE FUNCTION pred_backtest(p_dias INTEGER DEFAULT 30) RETURNS JSONB
LANGUAGE sql STABLE AS $$
    WITH corte AS (SELECT now() - make_interval(days => p_dias) AS t),
    previo AS (
        SELECT v.celda_x, v.celda_y, sum(v.puntaje) AS pts FROM corte, riesgo_calcular(corte.t) v GROUP BY 1, 2
    ),
    despues AS (
        SELECT DISTINCT round(ST_X(r.geom) / 0.01)::integer AS x, round(ST_Y(r.geom) / 0.01)::integer AS y
          FROM reportes r, corte WHERE r.estado <> 'rechazado' AND r.creado_en > corte.t
    ),
    top AS (SELECT * FROM previo ORDER BY pts DESC LIMIT 20),
    r AS (
        SELECT (SELECT count(*) FROM previo) AS celdas,
               (SELECT count(*) FROM top) AS evaluadas,
               (SELECT count(*) FROM top t JOIN despues d ON d.x = t.celda_x AND d.y = t.celda_y) AS aciertos,
               (SELECT count(*) FROM previo p JOIN despues d ON d.x = p.celda_x AND d.y = p.celda_y) AS con_reportes
    )
    SELECT jsonb_build_object(
        'dias', p_dias, 'celdas_con_historial', celdas, 'celdas_evaluadas', evaluadas, 'aciertos', aciertos,
        'tasa_modelo', CASE WHEN evaluadas > 0 THEN round(aciertos::numeric / evaluadas, 2) END,
        'tasa_base',   CASE WHEN celdas > 0 THEN round(con_reportes::numeric / celdas, 2) END,
        'suficiente', evaluadas >= 10)
    FROM r;
$$;

CREATE OR REPLACE FUNCTION admin_prediccion(p_categoria TEXT DEFAULT NULL) RETURNS TEXT
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'generado_en', (SELECT max(calculado_en) FROM riesgo_celdas),
        'parametros', jsonb_build_object('celda_km', 1.1, 'vida_media_dias', 30, 'foco_dias', 90, 'foco_min_reportes', 3),
        'celdas', pred_top_celdas(p_categoria, 10),
        'focos', pred_focos(p_categoria),
        'patrones', pred_patrones(p_categoria),
        'backtest', pred_backtest(30)
    )::text;
$$;

-- Recalculo a demanda (queda en auditoria).
CREATE OR REPLACE FUNCTION admin_refrescar_riesgo(p_actor INTEGER) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_n INTEGER;
BEGIN
    v_n := refrescar_riesgo();
    INSERT INTO auditoria (id_actor, accion, entidad, detalle)
    VALUES (p_actor, 'prediccion.refrescar', 'prediccion', jsonb_build_object('filas', v_n));
    RETURN v_n;
END;
$$;
