# Base de datos

PostgreSQL + PostGIS. Modelo simplificado: usuarios, catálogo de incidentes, **provincias**
(solo para ubicar al usuario y dar feedback visual) y **reportes** con su coordenada exacta (`geom`, WGS84).

## Orden de ejecución

Lo más simple es el script, que aplica todo en orden y con `ON_ERROR_STOP` (idempotente):

```bash
database/aplicar.sh "$DATABASE_URL"        # esquema + catálogo + provincias (Neon / producción)
database/aplicar.sh reportes --demo        # además, usuarios y reportes de ejemplo (SOLO base local)
```

Equivale a ejecutar, en este orden:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f database/schema/01_extensions.sql \
  -f database/schema/02_tables.sql \
  -f database/schema/03_functions.sql \
  -f database/schema/04_views.sql \
  -f database/schema/05_admin.sql \
  -f database/schema/06_derivaciones.sql \
  -f database/schema/07_prediccion.sql \
  -f database/seed/01_categorias_ejemplo.sql \
  -f database/seed/02_provincias.sql
```

**Seeds**

| Archivo | Contenido |
|---|---|
| `seed/01_categorias_ejemplo.sql` | 3 categorías y 14 incidentes con su vigencia (`ttl_horas`). Edítalo a tu catálogo; al repetirlo se restablecen las vigencias de esos incidentes |
| `seed/02_provincias.sql` | 14 provincias y comarcas (generado por `etl/`, no editar a mano) |
| `seed/dev/01_demo.sql` | **Solo desarrollo.** 3 usuarios con contraseña conocida (`clave-1234`) y 10 reportes. Exige `PGOPTIONS="-c app.permitir_demo=on"`; `aplicar.sh --demo` lo pone |

**Primer administrador (producción):** regístrate en la app y promuévete con
`UPDATE usuarios SET rol='admin' WHERE lower(correo)=lower('<tu-correo>');`. No hay contraseñas de administrador en el repo.

En Neon, `DATABASE_URL` es la cadena de conexión de la rama (no la guardes en el repo).

Los archivos de `schema/` son **idempotentes**: para actualizar una base existente (por ejemplo, tras la Fase 1) basta con volver a ejecutarlos en el mismo orden. 

## Contrato con la API

| Objeto | Devuelve |
|---|---|
| `registrar_usuario(nombre, apellido, correo, contrasena)` | `id_usuario` (hash bcrypt con pgcrypto). Correo repetido → `unique_violation` |
| `autenticar_usuario(email, password)` | 0 o 1 fila: `id_usuario, nombre, apellido, correo, rol, reputacion, nivel, baneado` |
| `nivel_reputacion(p)`, `calcular_confianza(rep, votos)` | Nivel 0/1/2 (umbrales 5 y 20 puntos) y confianza 0–100 del reporte |
| `get_categorias()` | `id_categoria, nombre` |
| `get_incidentes_por_categoria(id)` | `id_incidente, nombre` |
| `provincia_de_punto(lon, lat)` | `id_provincia, codigo, nombre`. Vacío si el punto está a más de ~5 km de Panamá |
| `crear_reporte(id_usuario, geometry_json, properties_json, id_incidente, clave?)` | `id_reporte`. Calcula `id_provincia`, fija la vigencia (`incidentes.ttl_horas`) y aplica límites según el nivel del autor (5/8/12 por 10 min y 30/50/80 por día), duplicado a 50 m y solo Panamá. La misma `clave` devuelve el reporte ya creado. SQLSTATE: `PR001` límite, `PR002` duplicado, `PR003` fuera de Panamá, `PR004` incidente inexistente, `PR005` cuenta restringida |
| `votar_reporte(id_usuario, id_reporte, tipo, lon, lat)` | `estado_final, sigue, resuelto`. Exige estar a menos de 500 m; 3 votos «resuelto» cierran, 2 «sigue» reabren (48 h); la 2.ª confirmación da +1 de reputación al autor. `PR006` no disponible, `PR007` lejos, `PR008` es tu reporte |
| `denunciar_reporte(id_usuario, id_reporte, motivo)` | total de denuncias. `PR009` ya denunciado |
| `reporte_set_estado(id_reporte, estado, actor, origen, nota)` | Cambia el estado y lo anota en `reporte_estados` |
| `reportes_geojson(since, limit)` | FeatureCollection. Sin `since`: reportes vigentes. Con `since`: todo lo que cambió después (incluye resueltos/rechazados para retirarlos) |
| `foto_registrar(id_usuario, id_reporte, mime)`, `foto_confirmar(id_usuario, id_foto, bytes)`, `foto_descartar(...)` | Fotos: solo el autor, máx. 3 por reporte y 10 por día (`PR010`, `PR011`). Nivel 0 → `pendiente`; nivel ≥ 1 → `visible` |
| `expirar_reportes()`, `rutear_pendientes()`, `mantenimiento_db()`, `fotos_abandonadas_reclamar()` | Mantenimiento periódico: vence reportes, encola envíos según las reglas y retira subidas abandonadas. Ver `schema/06_derivaciones.sql` |
| `envios_reclamar(n)`, `envio_resultado(id, ok, error)` | Cola de envíos (outbox): reserva con `SKIP LOCKED` y registra el resultado (espera 5, 10, 20… min; `fallido` tras 6 intentos) |
| `admin_instituciones()`, `admin_guardar_institucion(...)`, `admin_guardar_regla(...)`, `admin_borrar_regla(...)`, `admin_envios(estado)`, `admin_accion_envio(...)` | Administración de instituciones, reglas de ruteo y envíos (solo admin) |
| `riesgo_calcular(corte)`, `riesgo_indice(puntaje)`, `riesgo_nivel(indice)`, vista materializada `riesgo_celdas`, `refrescar_riesgo()`, `riesgo_geojson(categoria, min, limit)` | Predicción de riesgo (Fase 4): puntaje por celda de 0.01° con decaimiento (vida media 30 días) y peso por confianza. El mantenimiento refresca la vista cada hora. Ver `schema/07_prediccion.sql` |
| `admin_prediccion(categoria)`, `pred_top_celdas`, `pred_focos` (DBSCAN), `pred_patrones`, `pred_backtest`, `admin_refrescar_riesgo(actor)` | Lecturas del panel de predicción y recálculo a demanda (auditado) |
| `admin_resumen()`, `admin_reportes(...)`, `admin_reporte_detalle(id)`, `admin_fotos(estado)`, `admin_usuarios(q)`, `admin_auditoria()` | Lecturas del panel (JSON). Ver `schema/05_admin.sql` |
| `admin_set_estado_reporte(actor, id, estado, nota)`, `admin_moderar_foto(actor, id, accion, nota)`, `admin_set_usuario(actor, id, rol, baneado)` | Acciones del panel; cada una escribe en `auditoria`. `PR012` no puedes modificarte, `PR013` sin permiso (solo `admin` cambia roles o toca a otros admins) |
| `reporte_detalle(id, id_usuario?)`, `mis_reportes(id_usuario)` | JSON de detalle público (con línea de tiempo) y de los reportes del usuario |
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
