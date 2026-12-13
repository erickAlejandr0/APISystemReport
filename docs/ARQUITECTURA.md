# Arquitectura: decisiones (ADR)

## 2. Decisiones arquitectónicas (ADR)

### ADR-001. Monorepo (un solo repo, carpetas por responsabilidad)
- **Estado:** Aceptada.
- **Contexto:** un solo desarrollador, un solo ritmo de release, API y frontend que cambian juntos (contrato de endpoints), proyecto de portafolio.
- **Decisión:** un repo con `backend/`, `frontend/` y `database/`. Cada servicio se despliega por separado desde su carpeta.
- **Alternativas descartadas:** dos repos (útil con equipos o ciclos de release distintos, o backend consumido por varios clientes; no es el caso).
- **Consecuencias:** cambios de contrato en un solo PR; CI con filtros de ruta para no reconstruir todo en cada commit.

### ADR-002. Base de datos: Neon Free (PostgreSQL con PostGIS)
- **Estado:** Aceptada.
- **Contexto:** la lógica usa PostGIS, funciones, procedimientos y vistas; se necesita Postgres real, gratuito, sin tarjeta y sin pausas manuales.
- **Decisión:** Neon Free. PostGIS se habilita con `CREATE EXTENSION postgis;`. Cómputo que escala a cero; 1 GB por proyecto.
- **Alternativas descartadas:**
  - Supabase Free: 500 MB y pausa por inactividad de 7 días (riesgo de demo caído). Su auth/storage no se aprovechan porque la API ya implementa su autenticación.
  - Render Postgres Free: expira a los 30 días.
- **Consecuencias:** primer acceso tras inactividad con arranque en frío de la BD (segundos). Usar el endpoint con pooler y desactivar la caché de sentencias preparadas de `asyncpg`.

### ADR-003. API: FastAPI en contenedor sobre Google Cloud Run
- **Estado:** Aceptada.
- **Contexto:** tráfico esporádico, costo cero, arranque rápido, código existente que no se quiere reescribir, respuestas GeoJSON potencialmente grandes.
- **Decisión:** contenedor Docker con `gunicorn` (1 worker, `UvicornWorker`) en Cloud Run, mínimo de instancias 0, máximo 1–2.
- **Alternativas descartadas:**
  - Render Free: se apaga a los 15 min y tarda ~1 minuto en volver. Es el **plan B** si no hay tarjeta.
  - AWS Lambda + Mangum: obliga a adaptar la app, compilar `asyncpg` para Lambda y tiene límite de respuesta cercano a 6 MB (las capas GeoJSON podrían acercarse). **Plan C** si se quiere todo en AWS.
  - Amplify Gen 2 / nueva Amplify como backend: requeriría reescribir a TypeScript/funciones o migrar la lógica SQL.
- **Consecuencias:** Cloud Run pide tarjeta y un presupuesto por sí solo no frena el gasto: se mitiga con `--max-instances` y alertas (ADR-006). El contenedor es portable (App Runner/ECS en el futuro).

### ADR-004. Frontend: Next.js en AWS Amplify (plan Basic)
- **Estado:** Aceptada.
- **Contexto:** interfaz web (login, formulario de reporte, mapa con capas GeoJSON); coste cero.
- **Decisión:** Next.js 15.5.x (App Router + TypeScript) en Amplify Basic, con directorio raíz `frontend/`.
- **Alternativas descartadas:** Vercel Hobby (uso no comercial), Cloudflare (otro ecosistema). Amplify se elige por coherencia con el perfil de arquitectura en AWS y porque no genera cargos por exceso en Basic.
- **Consecuencias:** límites del plan Basic (por mes): 1 millón de peticiones CDN, 100 GB de transferencia, 5 vCPU-horas de cómputo (incluye builds). Al superar CDN/transferencia Amplify deja de servir el sitio en lugar de cobrar. Usar Next 15.5.x para ser compatible tanto con la nueva Amplify (15.5.15+) como con Amplify Hosting clásico (hasta 15).

### ADR-005. Comunicación: frontend llama directo a la API por HTTPS
- **Estado:** Aceptada.
- **Decisión:** el frontend usa `NEXT_PUBLIC_API_URL` (URL pública de Cloud Run). CORS en FastAPI restringido al dominio del frontend. No se usa proxy/rewrite (los rewrites a hosts externos no están disponibles en la nueva Amplify).
- **Consecuencias:** hay que mantener CORS al día con los dominios (producción y previews).

### ADR-006. Costo cero con barreras de seguridad
- **Estado:** Aceptada.
- **Decisión y controles:**
  - Cloud Run: `--min-instances=0`, `--max-instances=2`, alerta de presupuesto en USD 1.
  - Neon: un solo proyecto, 1 GB; vigilar tamaño de tablas con geometrías.
  - Amplify: plan Basic, sin overage (no existe en Basic).
  - Activar gzip en FastAPI y servir las provincias como archivo estático (cacheable) desde el frontend.

### ADR-007. Sesión, anti-abuso y mapa (resuelta)
- **Estado:** Aceptada.
- **Sesión:** `/usuarios/autenticar` devuelve un JWT HS256 de 60 min (`JWT_SECRET`, mínimo 32 caracteres). El frontend lo guarda en `sessionStorage`; el id del autor sale siempre del token, nunca del cuerpo.
- **Anti-abuso:** la regla de negocio vive en la base (`crear_reporte`): 5 reportes por usuario cada 10 min, 30 por día, rechazo de duplicados a 50 m, solo dentro de Panamá, con bloqueo por usuario para evitar condiciones de carrera. Además, límite por IP en login (10/min), registro (5/h) y creación (20/min) con `slowapi` (en memoria, por instancia).
- **Datos geográficos:** solo provincias (14, desde Overture Maps, licencia ODbL). Cada reporte guarda su coordenada exacta (`geom`) y la provincia se deriva en el servidor. La provincia del usuario se detecta en el navegador y su ubicación no se envía salvo al reportar.
- **Mapa:** MapLibre GL con teselas OpenFreeMap; clima con Open-Meteo (sin clave).
- **Tiempo casi real:** sondeo cada 15 s con `GET /capas/reportes?since=` solo con la pestaña visible; los reportes propios se muestran de forma optimista.
- **Pendiente:** fotos adjuntas (requieren almacenamiento aparte) y Turnstile en el registro.

