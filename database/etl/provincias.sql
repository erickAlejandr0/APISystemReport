-- Extrae provincias y comarcas de Panama desde Overture Maps (divisions / division_area)
-- y las escribe como GeoJSON simplificado (WGS84).
-- Uso (desde la raiz del repo):
--   duckdb -c ".read database/etl/provincias.sql"
--   python3 database/etl/geojson_to_sql.py   # genera database/seed/02_provincias.sql
-- Actualiza la version de release segun https://docs.overturemaps.org
INSTALL spatial; INSTALL httpfs;
LOAD spatial; LOAD httpfs;
SET s3_region = 'us-west-2';
SET geometry_always_xy = true;  -- GeoJSON usa [lon, lat]

COPY (
    SELECT
        region                                           AS codigo,
        regexp_replace(names.primary, '^Provincia de ', '') AS nombre,
        id                                               AS overture_id,
        ST_SimplifyPreserveTopology(geometry, 0.002)    AS geom
    FROM read_parquet(
        's3://overturemaps-us-west-2/release/2026-11-18.0/theme=divisions/type=division_area/*',
        hive_partitioning = 1)
    WHERE country = 'PA' AND subtype = 'region' AND class = 'land'
    ORDER BY region
) TO 'database/data/provincias.geojson'
WITH (FORMAT GDAL, DRIVER 'GeoJSON', LAYER_CREATION_OPTIONS 'COORDINATE_PRECISION=4');
