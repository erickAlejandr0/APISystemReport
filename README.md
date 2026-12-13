# 🌎 APISystemReport

Mapa ciudadano de incidentes en Panamá: la gente reporta baches, fallas de servicios y problemas ambientales sobre un mapa interactivo, y todos los ven casi en tiempo real. Incluye el clima de la zona, límites de provincias y protecciones contra spam.

![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=flat-square&logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15.5-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791?style=flat-square&logo=postgresql&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre-GL-396CB2?style=flat-square)

## Arquitectura

```
Navegador ──► Amplify (Next.js 15 + MapLibre) ──HTTPS──► Cloud Run (FastAPI) ──► Neon (PostgreSQL + PostGIS)
     │                                                                              
     └──► Open-Meteo (clima) · OpenFreeMap (teselas)
```

| Carpeta | Contenido |
|---|---|
| [`backend/`](backend) | API FastAPI (asyncpg, JWT, límites de frecuencia), Dockerfile para Cloud Run |
| [`frontend/`](frontend) | Next.js 15 (App Router, TypeScript, Tailwind), mapa, clima, reportes en vivo |
| [`database/`](database) | Esquema SQL versionado, semillas, ETL de provincias (Overture Maps) |
| [`docs/`](docs) | [Decisiones de arquitectura](docs/ARQUITECTURA.md) y [guía de despliegue](docs/DESPLIEGUE.md) |

## Funciones

- Mapa a pantalla completa centrado en Panamá, con detección de tu provincia y resaltado de sus límites.
- Clima actual de la zona seleccionada.
- Reportar solo con el mapa y tarjetas: categoría, incidente, lugar y detalle opcional. Aparece al instante.
- Cuenta obligatoria para reportar, con JWT de 60 min.
- Anti-abuso en la base de datos: 5 reportes por 10 min y 30 por día por usuario, rechazo de duplicados a 50 m y solo ubicaciones dentro de Panamá. Límites por IP en login, registro y creación.

## Correr en local

Requisitos: Python 3.12, Node 22+, PostgreSQL con PostGIS.

**1. Base de datos**

```bash
createdb reportes
database/aplicar.sh reportes --demo
```

Aplica el esquema, el catálogo de incidentes y las 14 provincias (idempotente), y con `--demo` crea tres usuarios de
prueba (`admin@api.co`, `mod@api.co`, `ciudadano@api.co`; contraseña `clave-1234`) y 10 reportes de ejemplo. **`--demo` es solo
para una base local**: el seed se niega a correr sin una bandera explícita.

**2. Backend** (puerto 8080)

```bash
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env     # completa PG_* y JWT_SECRET (openssl rand -hex 32)
uvicorn app.main:app --port 8080
```

Documentación interactiva en `http://localhost:8080/docs`.

**3. Frontend** (puerto 3000)

```bash
cd frontend
cp .env.example .env.local
npm install && npm run dev
```

## API

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/usuarios/registrar` | Crea la cuenta (409 si el correo existe) |
| POST | `/usuarios/autenticar` | Devuelve `access_token` y datos del usuario |
| GET | `/usuarios/me` | Perfil con rol, reputación y nivel (requiere token) |
| GET | `/reportes/loadCategoria` | Categorías |
| GET | `/reportes/loadIncidentes/{id}` | Incidentes de una categoría |
| POST | `/reportes/crearReporte` | Crea un reporte (requiere token). 429 límite, 409 duplicado, 422 fuera de Panamá. `clave` (UUID) opcional para reintentos seguros |
| GET | `/reportes/mios` | Tus reportes con su estado (requiere token) |
| GET | `/reportes/{id}` | Detalle público: estado, votos, confianza, línea de tiempo, fotos e instituciones a las que se derivó. El frontend lo muestra en `/r/{id}` (página compartible) |
| POST | `/reportes/{id}/votar` | `sigue` o `resuelto`; hay que estar a menos de 500 m (el autor puede cerrar el suyo) |
| POST | `/reportes/{id}/denunciar` | Denuncia (`falso`, `duplicado`, `ofensivo`, `otro`) |
| POST | `/reportes/{id}/fotos` | Reserva una foto (solo el autor; máx. 3 por reporte): devuelve una URL firmada para subirla directo al bucket. 501 si las fotos están desactivadas |
| POST | `/fotos/{id}/confirmar` | Valida lo subido (tamaño ≤ 5 MB y firma JPEG/WebP real). Nivel 0 → `pendiente` (la revisa un moderador); nivel ≥ 1 → `visible` |
| GET | `/admin/resumen`, `/admin/reportes`, `/admin/reportes/{id}`, `/admin/fotos`, `/admin/usuarios` | Panel: métricas, reportes (filtros y búsqueda), cola de fotos y usuarios. Rol `moderador` o `admin` |
| POST | `/admin/reportes/{id}/estado`, `/admin/fotos/{id}/moderar`, `/admin/usuarios/{id}` | Acciones de moderación. Cambiar roles solo lo hace un `admin`; todo queda en la auditoría |
| GET | `/admin/auditoria` | Registro de acciones (solo `admin`) |
| GET/POST/PUT | `/admin/instituciones`, `/admin/instituciones/{id}/reglas[/{id_regla}]`, POST `/admin/reglas/{id}/borrar` | Instituciones destinatarias y sus reglas de ruteo (categoría, provincia, confianza mínima). Solo `admin` |
| GET/POST | `/admin/envios`, `/admin/envios/{id}`, `/admin/mantenimiento` | Cola de envíos (reintentar/cancelar) y mantenimiento a demanda. Solo `admin` |
| POST | `/internal/mantenimiento` | Para Cloud Scheduler: vence reportes, enruta y despacha la cola. Exige `Authorization: Bearer $MANTENIMIENTO_TOKEN` (sin token configurado responde 404) |
| GET | `/prediccion/riesgo?categoria=&min_riesgo=15` | Zonas de riesgo (celdas de ~1 km, índice 0-100) como polígonos GeoJSON. Público y agregado; se cachea 5 min |
| GET/POST | `/admin/prediccion`, `/admin/prediccion/refrescar` | Panel de predicción: ranking de celdas, focos (DBSCAN), patrones por hora/día y retroprueba. Ver: `moderador` o `admin`; recalcular: solo `admin` |
| GET | `/capas/provincias` | Provincias en GeoJSON |
| GET | `/capas/reportes?since=&limit=` | Reportes vigentes en GeoJSON; con `since` devuelve lo que cambió (incluye cierres, para retirarlos del mapa) |

## Variables de entorno del backend

| Variable | Descripción |
|---|---|
| `PG_USER`, `PG_PASS`, `PG_DB`, `PG_HOST`, `PG_PORT` | Conexión a PostgreSQL |
| `PG_SSL` | `require` en Neon; vacío en local |
| `CORS_ORIGINS` | Orígenes permitidos, separados por comas |
| `JWT_SECRET` | Obligatoria, mínimo 32 caracteres |
| `TURNSTILE_SECRET` | Opcional. Con valor, el registro exige el CAPTCHA de Cloudflare Turnstile (el frontend usa `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) |
| `JWT_EXPIRE_MIN` | Duración del token (por defecto 60) |
| `FOTOS_BACKEND` | `gcs` (producción), `local` (desarrollo: guarda en disco y la API hace de bucket) o vacío (fotos desactivadas) |
| `GCS_BUCKET` | Nombre del bucket privado (con `gcs`) |
| `FOTOS_LOCAL_DIR`, `FOTOS_PUBLIC_URL` | Con `local`: carpeta de destino y URL pública de la API |
| `MANTENIMIENTO_TOKEN` | Mínimo 32 caracteres. Habilita `POST /internal/mantenimiento` (Cloud Scheduler) |
| `FRONTEND_URL` | URL pública del frontend; se usa en los enlaces `/r/{id}` de los envíos |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Opcionales: correo saliente para instituciones con canal `correo` |
| `ENVIOS_PERMITIR_PRIVADOS` | Solo pruebas: permite webhooks `http://` y a la red local. No usar en producción |

## Despliegue y CI

Pasos para Neon, Cloud Run, Amplify y Workload Identity en [`docs/DESPLIEGUE.md`](docs/DESPLIEGUE.md). Los workflows están en [`.github/workflows`](.github/workflows): `ci.yml` (typecheck, tests y build) y `deploy-backend.yml` (Cloud Run al cambiar `backend/`).

## Créditos y licencias de datos

Límites de provincias derivados de [Overture Maps](https://overturemaps.org) (datos de OpenStreetMap, ODbL). Mapa © OpenStreetMap contributors, OpenMapTiles y OpenFreeMap. Clima de [Open-Meteo](https://open-meteo.com).
