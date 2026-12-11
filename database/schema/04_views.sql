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
LEFT JOIN provincias p ON p.id_provincia = r.id_provincia;
