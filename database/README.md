# Base de datos

PostgreSQL + PostGIS. Modelo simplificado: usuarios, catálogo de incidentes, **provincias**
(solo para ubicar al usuario y dar feedback visual) y **reportes** con su coordenada exacta (`geom`, WGS84).

## Orden de ejecución

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f database/schema/01_extensions.sql \
  -f database/schema/02_tables.sql \
  -f database/schema/03_functions.sql \
  -f database/schema/04_views.sql

# Catálogo de ejemplo y provincias
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f database/seed/01_categorias_ejemplo.sql \
  -f database/seed/02_provincias.sql
```

En Neon, `DATABASE_URL` es la cadena de conexión de la rama (no la guardes en el repo).

## Contrato con la API

| Objeto | Devuelve |
|---|---|
| `registrar_usuario(nombre, apellido, correo, contrasena)` | `id_usuario` (hash bcrypt con pgcrypto). Correo repetido → `unique_violation` |
| `autenticar_usuario(email, password)` | 0 o 1 fila: `id_usuario, nombre, apellido, correo` |
| `get_categorias()` | `id_categoria, nombre` |
| `get_incidentes_por_categoria(id)` | `id_incidente, nombre` |
| `provincia_de_punto(lon, lat)` | `id_provincia, codigo, nombre`. Vacío si el punto está a más de ~5 km de Panamá |
| `CALL insertar_reportes(geometry_json, properties_json, id_incidente)` | inserta el punto y calcula `id_provincia` en el servidor |
| `v_provincias_geojson`, `vista_reportes_geojson` | una fila, columna `geojson` (FeatureCollection) |

## Provincias: origen de los datos

14 entradas (10 provincias y 4 comarcas) desde [Overture Maps](https://docs.overturemaps.org/guides/divisions)
(`division_area`, `subtype=region`), simplificadas a ~200 m. Datos derivados de OpenStreetMap (ODbL): conservar la atribución.

Para regenerar (requiere DuckDB; revisa la versión de release en `database/etl/provincias.sql`):

```bash
duckdb -c ".read database/etl/provincias.sql"
python3 database/etl/geojson_to_sql.py
```

`database/data/provincias.geojson` es también el archivo que puede servir el frontend para dibujar y resaltar provincias.
