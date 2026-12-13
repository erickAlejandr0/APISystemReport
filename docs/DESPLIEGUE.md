# Guía de despliegue: Neon + Google Cloud Run + AWS Amplify + CI/CD

Pasos que hace Erick en cada consola, en orden. Sustituye lo que va entre `<...>`.
**No pegues secretos (contraseñas, URL de Neon, tokens) en el chat, en commits ni en logs.**

## 0. Visión general

```
GitHub (main) ──push──► GitHub Actions
   │                      ├─ ci.yml            : typecheck, tests y build del frontend; import del backend
   │                      └─ deploy-backend.yml: si cambia backend/** → Cloud Run (build desde el Dockerfile)
   └──push──► AWS Amplify: build y despliegue del frontend (Next.js SSR) en cada push a main

Navegador ──► Amplify (frontend) ──► Cloud Run (API FastAPI) ──► Neon (PostgreSQL + PostGIS)
                                         ▲                        
Cloud Scheduler (cada hora) ─────────────┘ POST /internal/mantenimiento (Bearer token)
Navegador ──PUT directo──► Google Cloud Storage (fotos, URLs firmadas por la API)
```

**Orden obligatorio** (cada paso necesita datos del anterior):
1 Neon → 2 Google Cloud (proyecto y APIs) → 3 secretos y cuenta de servicio → 4 primer despliegue de la API →
5 Amplify → 6 conectar ambos (CORS) → 7 primer administrador → 8 Scheduler → 9 fotos → 10 CI/CD → 11 verificación.

**Qué necesitas:** cuenta de Google Cloud con facturación activa (hay capa gratuita), cuenta de AWS, el repo en GitHub,
`gcloud` instalado y autenticado (`gcloud auth login`) o **Cloud Shell** (el botón `>_` de la consola de Google Cloud, ya trae
`gcloud` y `git`), y `psql` para la base.

Variables que se usan en los comandos (ponlas una vez en tu terminal):

```bash
export PROJECT_ID=<id-del-proyecto>
export REGION=us-east1                  # cerca de Neon (aws-us-east-1)
export SERVICE=apisystemreport-api
```

## 1. Neon (base de datos)

El proyecto `SystemReportDB` ya existe (región `aws-us-east-1`, plan gratuito, restauración a un punto en el tiempo de 6 h).
Datos de conexión en **Neon Console → tu proyecto → Connect**: elige la rama `production`/principal, la base y el rol, y activa
**Connection pooling** (el host lleva `-pooler`). Anota por separado: host (pooler), base, usuario y contraseña.

```bash
export DATABASE_URL='<cadena de Neon con -pooler y sslmode=require>'
database/aplicar.sh "$DATABASE_URL"     # esquema 01–07 + catálogo + provincias (idempotente; NUNCA uses --demo aquí)
```

Termina imprimiendo `provincias: 14, categorias: 3, incidentes: 14`. Es seguro repetirlo para actualizar el esquema.
**Respaldos:** en el plan gratuito puedes restaurar hasta 6 h atrás desde Neon Console → Backup & Restore (o crear una rama
antes de un cambio riesgoso).

## 2. Google Cloud: proyecto, facturación y APIs

En la consola (console.cloud.google.com):

1. Selector de proyectos → **Proyecto nuevo** → nombre `apisystemreport` → anota el **ID** (`PROJECT_ID`).
2. **Facturación** → vincula una cuenta de facturación al proyecto.
3. **Facturación → Presupuestos y alertas → Crear presupuesto**: USD 1 al mes, alertas al 50 %, 90 % y 100 %.
4. Habilita estas **10 APIs**. En la consola: **APIs y servicios → Biblioteca**, busca el nombre exacto de la columna «Nombre en la consola» y pulsa **Habilitar**.

| Nombre en la consola | Identificador | Para qué se usa aquí |
|---|---|---|
| Cloud Run Admin API | `run.googleapis.com` | Crear y actualizar el servicio de la API (paso 4) |
| Cloud Build API | `cloudbuild.googleapis.com` | Construir la imagen Docker desde `backend/` en cada despliegue |
| Artifact Registry API | `artifactregistry.googleapis.com` | Guardar las imágenes construidas |
| Secret Manager API | `secretmanager.googleapis.com` | Guardar `pg-pass`, `jwt-secret`, `mantenimiento-token` (paso 3) |
| Cloud Scheduler API | `cloudscheduler.googleapis.com` | El job horario de mantenimiento (paso 8) |
| Cloud Storage API | `storage.googleapis.com` | El bucket de fotos (paso 9a); opcional si no usará fotos |
| Identity and Access Management (IAM) API | `iam.googleapis.com` | Crear las cuentas de servicio `api-runtime` y `gh-deployer` |
| IAM Service Account Credentials API | `iamcredentials.googleapis.com` | Firmar las URLs de subida de fotos y la autenticación federada de GitHub |
| Security Token Service API | `sts.googleapis.com` | Intercambiar el token de GitHub por acceso a Google (paso 10) |
| Cloud Resource Manager API | `cloudresourcemanager.googleapis.com` | Que `gcloud projects describe` y `add-iam-policy-binding` funcionen (paso 10) |

Con el comando (hace lo mismo):

```bash
gcloud config set project $PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com
```

Tardan 1–2 minutos. Comprobación: `gcloud services list --enabled | grep -c googleapis` debe mostrar al menos 10 líneas. Si un comando posterior falla con «API has not been used in project … before», el mensaje trae el nombre de la que falta: habilítala y repite.

## 3. Secretos y cuenta de servicio de la API

**Secretos** (Consola: *Secret Manager*; o con comandos). Nunca van en variables de entorno en claro:

```bash
read -rs -p "Contraseña de Neon: " NEON_PASS; echo
printf '%s' "$NEON_PASS" | gcloud secrets create pg-pass --data-file=-; unset NEON_PASS
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create jwt-secret --data-file=-
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create mantenimiento-token --data-file=-
```

**Cuenta de servicio con la que corre la API** (mínimos privilegios; no uses la cuenta por defecto de Compute):

```bash
gcloud iam service-accounts create api-runtime --display-name "API en Cloud Run"
export RUNTIME_SA=api-runtime@$PROJECT_ID.iam.gserviceaccount.com
for S in pg-pass jwt-secret mantenimiento-token; do
  gcloud secrets add-iam-policy-binding $S --member "serviceAccount:$RUNTIME_SA" --role roles/secretmanager.secretAccessor
done
```

## 4. Primer despliegue de la API en Cloud Run

Ejecútalo una vez a mano (crea el repositorio de imágenes y el servicio). Desde la raíz del repo clonado (en Cloud Shell:
`git clone https://github.com/erickAlejandr0/APISystemReport && cd APISystemReport`).

Las variables llevan `^@^` como separador porque `CORS_ORIGINS` puede contener comas. Para el primer despliegue aún no
existe el dominio de Amplify: deja `http://localhost:3000` y se corrige en el paso 6.

```bash
gcloud run deploy $SERVICE --source backend --region $REGION \
  --service-account $RUNTIME_SA \
  --allow-unauthenticated --min-instances 0 --max-instances 2 \
  --set-env-vars "^@^PG_HOST=<host-pooler-de-neon>@PG_PORT=5432@PG_DB=<base>@PG_USER=<usuario>@PG_SSL=require@CORS_ORIGINS=http://localhost:3000@FRONTEND_URL=http://localhost:3000" \
  --set-secrets "PG_PASS=pg-pass:latest,JWT_SECRET=jwt-secret:latest,MANTENIMIENTO_TOKEN=mantenimiento-token:latest"
```

- `--allow-unauthenticated`: la API es pública (la autorización la hace la propia API con JWT). Si una política de la organización
  lo bloquea, ver «Problemas frecuentes».
- Mínimo 0 instancias = cuesta cero en reposo (el primer request tras un rato tarda unos segundos: arranque en frío de Cloud Run
  y de Neon).
- Al terminar imprime la **URL del servicio** (`https://apisystemreport-api-xxxx-ue.a.run.app`). Guárdala como `API_URL`.

Comprobación: `curl "$API_URL/capas/provincias" | head -c 200` debe devolver GeoJSON, y `$API_URL/docs` abre la documentación.

## 5. AWS Amplify (frontend Next.js)

En la consola de AWS (región **us-east-1**) → **AWS Amplify → Create new app (Host your web app)**:

1. **GitHub** → autoriza la aplicación de Amplify y elige **solo** este repositorio → rama `main`.
2. Marca **«My app is a monorepo»** y escribe el directorio raíz **`frontend`**. Amplify leerá el `amplify.yml` de la raíz del repo
   (ya trae `appRoot: frontend`, `npm ci`, `npm run build` y `baseDirectory: .next`).
3. El framework se detecta como **Next.js – SSR** (plataforma *Web compute*). El rol de servicio por defecto sirve.
4. **Variables de entorno** (se leen **al compilar**, porque `NEXT_PUBLIC_*` se incrusta en el bundle y en la política CSP):
   - `NEXT_PUBLIC_API_URL` = `<API_URL>` (la URL de Cloud Run, sin `/` final)
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = clave pública de Turnstile (opcional, ver paso 9b)
   - `AMPLIFY_MONOREPO_APP_ROOT` = `frontend` (solo si el asistente no la creó)
5. **Save and deploy**. Fases: Provision → Build → Deploy → Verify. La URL será `https://main.<id>.amplifyapp.com`
   (guárdala como `WEB_URL`; un dominio propio se añade luego en *Hosting → Custom domains*).

> Cambiar una variable `NEXT_PUBLIC_*` exige **volver a compilar** (Amplify → la rama → *Redeploy this version*).

Si el primer build falla (no se pudo confirmar el formato exacto de `amplify.yml` para monorepos con la documentación vigente de AWS):
- *«No se encuentra baseDirectory / .next»* → en `amplify.yml` cambia `baseDirectory: .next` por `baseDirectory: frontend/.next`.
- *Error de versión de Node* → añade `- nvm use 22` al principio de `preBuild`.
- *«No existe …/database/data/provincias.geojson»* → el build necesita todo el repo (copia `database/data/` a `public/`); revisa
  que el directorio raíz sea `frontend` y no que Amplify haya clonado solo esa carpeta.

## 6. Conectar frontend y API (CORS)

Con la `WEB_URL` ya conocida, actualiza la API (sin `/` final; varios orígenes separados por coma):

```bash
gcloud run services update $SERVICE --region $REGION \
  --update-env-vars "^@^CORS_ORIGINS=<WEB_URL>@FRONTEND_URL=<WEB_URL>"
```

Abre la `WEB_URL`: el mapa debe cargar provincias y reportes. Si la consola del navegador muestra errores de CORS, el origen no
coincide exactamente (esquema, subdominio, barra final).

## 7. Primer administrador

No hay cuentas ni contraseñas de administrador en el repo. Regístrate en la app (`WEB_URL`) y promuévete:

```bash
psql "$DATABASE_URL" -c "UPDATE usuarios SET rol='admin' WHERE lower(correo)=lower('<tu-correo>')"
```

Cierra sesión y vuelve a entrar: aparece **🛡️ Panel de administración** en el menú de usuario (`/admin`). El rol se lee de la base
en cada petición, así que también se puede quitar al instante.

## 8. Mantenimiento programado (Cloud Scheduler)

El mantenimiento vence reportes, enruta a instituciones, despacha la cola de envíos, retira fotos abandonadas y recalcula el
riesgo. Cada hora (Neon se duerme entre llamadas; ir más rápido consume cuota). Los 3 primeros jobs son gratuitos.

```bash
export API_URL=$(gcloud run services describe $SERVICE --region $REGION --format 'value(status.url)')
TOKEN=$(gcloud secrets versions access latest --secret mantenimiento-token)
gcloud scheduler jobs create http mantenimiento-reportes --location $REGION --schedule "0 * * * *" \
  --uri "$API_URL/internal/mantenimiento" --http-method POST \
  --headers "Authorization=Bearer $TOKEN" --attempt-deadline 180s
unset TOKEN
gcloud scheduler jobs run mantenimiento-reportes --location $REGION      # prueba inmediata
```

Verifica en *Cloud Scheduler* que el último resultado sea «Success», o en el panel **/admin → Derivaciones → Ejecutar mantenimiento**.
El token queda visible para quien tenga permisos de lectura sobre el job; si rotas el secreto, actualiza también el job.

## 9. Fotos (Google Cloud Storage) y CAPTCHA

**9a. Bucket privado de fotos.** El navegador sube directo con una URL firmada; el bucket debe permitir el origen de Amplify.

```bash
gcloud storage buckets create gs://<bucket-fotos> --location $REGION --uniform-bucket-level-access --public-access-prevention
cat > cors.json <<'EOF'
[{"origin": ["<WEB_URL>"], "method": ["PUT", "GET"], "responseHeader": ["Content-Type", "x-goog-content-length-range"], "maxAgeSeconds": 3600}]
EOF
gcloud storage buckets update gs://<bucket-fotos> --cors-file=cors.json
gcloud storage buckets add-iam-policy-binding gs://<bucket-fotos> --member "serviceAccount:$RUNTIME_SA" --role roles/storage.objectAdmin
# La API firma las URLs con su propia identidad (sin llaves): necesita poder firmar como ella misma.
gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --member "serviceAccount:$RUNTIME_SA" --role roles/iam.serviceAccountTokenCreator
gcloud run services update $SERVICE --region $REGION --update-env-vars "FOTOS_BACKEND=gcs,GCS_BUCKET=<bucket-fotos>"
```

Sin `FOTOS_BACKEND` las fotos quedan desactivadas (501) y el resto funciona igual. Las URLs firmadas duran 10 min (subida) y 15 min
(lectura); el archivo no puede pasar de 5 MB.

**9b. CAPTCHA del registro (opcional, recomendado).** En dash.cloudflare.com → *Turnstile → Add widget*: dominio = el de `WEB_URL`.
Obtienes una clave pública y una secreta.

```bash
printf '%s' '<clave-secreta>' | gcloud secrets create turnstile-secret --data-file=-
gcloud secrets add-iam-policy-binding turnstile-secret --member "serviceAccount:$RUNTIME_SA" --role roles/secretmanager.secretAccessor
gcloud run services update $SERVICE --region $REGION --update-secrets "TURNSTILE_SECRET=turnstile-secret:latest"
```

La clave pública va en Amplify como `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (y se vuelve a desplegar el frontend).

**9c. Correo saliente (opcional).** Solo si alguna institución usa el canal «correo»: define `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_FROM` con `--update-env-vars` y `SMTP_PASS` como secreto, igual que arriba.

## 10. CI/CD con GitHub Actions

**Qué hace cada flujo** (ya están en `.github/workflows/`):

| Flujo | Cuándo | Qué hace |
|---|---|---|
| `ci.yml` | cada PR y cada push a `main` | Frontend: `npm ci`, typecheck, tests, build. Backend: instala dependencias y comprueba que la app importa |
| `deploy-backend.yml` | push a `main` que toque `backend/**` (o a mano: *Run workflow*) | Autentica con Workload Identity Federation (sin llaves) y despliega a Cloud Run desde el Dockerfile. Conserva variables y secretos del primer despliegue |
| Amplify | cada push a `main` | Compila y publica el frontend |

**Una sola vez — identidad federada para GitHub** (sin guardar llaves de Google en GitHub):

```bash
export PROJECT_NUM=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
export REPO=erickAlejandr0/APISystemReport
gcloud iam service-accounts create gh-deployer --display-name "GitHub deployer"
export SA=gh-deployer@$PROJECT_ID.iam.gserviceaccount.com
for ROL in roles/run.admin roles/cloudbuild.builds.editor roles/artifactregistry.writer roles/storage.admin roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member "serviceAccount:$SA" --role $ROL
done
# Para desplegar «como» las cuentas que usa el servicio y la compilación:
gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --member "serviceAccount:$SA" --role roles/iam.serviceAccountUser
gcloud iam service-accounts add-iam-policy-binding $PROJECT_NUM-compute@developer.gserviceaccount.com \
  --member "serviceAccount:$SA" --role roles/iam.serviceAccountUser

gcloud iam workload-identity-pools create github --location global
gcloud iam workload-identity-pools providers create-oidc github-repo --location global \
  --workload-identity-pool github --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition "assertion.repository=='$REPO'"
gcloud iam service-accounts add-iam-policy-binding $SA --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUM/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"

echo "GCP_WIF_PROVIDER = projects/$PROJECT_NUM/locations/global/workloadIdentityPools/github/providers/github-repo"
echo "GCP_SA_EMAIL     = $SA"
```

En GitHub → **Settings → Secrets and variables → Actions → New repository secret** crea `GCP_WIF_PROVIDER` y `GCP_SA_EMAIL` con esos
dos valores. Prueba con **Actions → deploy-backend → Run workflow**.

**Protección de la rama:** GitHub → *Settings → Branches → Add rule* para `main`: exigir pull request y que pase el check `ci`,
para que ni el backend ni el frontend se desplieguen con tests rotos.

## 11. Flujo diario de cambios

1. Rama → cambios → **Pull request**: corre `ci`.
2. Si el cambio toca el esquema: aplica `database/aplicar.sh "$DATABASE_URL"` **antes** de fusionar (los cambios son idempotentes y
   compatibles hacia atrás, así que la API vieja sigue funcionando mientras tanto). Ningún flujo toca la base automáticamente.
3. Fusionar a `main`: Cloud Run (si cambió `backend/**`) y Amplify se despliegan solos.
4. **Reversión:**
   - API: *Cloud Run → servicio → Revisiones* → «Gestionar tráfico» al 100 % a la revisión anterior (o
     `gcloud run services update-traffic $SERVICE --region $REGION --to-revisions=<revision>=100`).
   - Frontend: *Amplify → la rama → el build anterior → Redeploy this version*.
   - Base: Neon *Backup & Restore* (hasta 6 h atrás en el plan gratuito).

## 12. Lista de verificación final

- [ ] `curl $API_URL/capas/provincias` devuelve 14 provincias; `$API_URL/docs` abre.
- [ ] `WEB_URL` carga el mapa con provincias y sin errores de CORS en la consola del navegador.
- [ ] Registro e inicio de sesión funcionan; un reporte aparece al instante.
- [ ] Tu usuario es admin: `/admin` abre y muestra las pestañas Resumen, Reportes, Fotos, Usuarios, Predicción, Derivaciones y Auditoría.
- [ ] El job de Scheduler dice «Success» y **/admin → Derivaciones → Ejecutar mantenimiento** responde sin error.
- [ ] Subir una foto en un reporte funciona (si activaste el bucket) y aparece en la cola de **/admin → Fotos** (nivel 0).
- [ ] `/r/<id>` de un reporte real abre sin sesión.
- [ ] Un `push` de prueba a `main` dispara `ci` y, si tocó `backend/`, el despliegue de Cloud Run.
- [ ] Hay una alerta de presupuesto en Google Cloud (y una en AWS Billing).

## 13. Instituciones destinatarias (Fase 3)

Se crean en **/admin → Derivaciones** con canal `webhook` (solo `https://`; se bloquean destinos en red privada) o `correo`
(requiere `SMTP_*`). Cada webhook recibe un `POST` JSON y, si tiene secreto, la cabecera
`X-Reportes-Firma: sha256=<hmac>` calculada como `HMAC_SHA256(secreto, X-Reportes-Timestamp + "." + cuerpo)`. Responde `2xx` para
confirmar; cualquier otra respuesta se reintenta (5, 10, 20… min; `fallido` tras 6 intentos y un admin puede reintentarlo).
Sin reglas, una institución no recibe nada.

## 14. Costos y límites

- **Cloud Run:** mínimo 0 instancias, máximo 2: sin tráfico no cuesta. **Artifact Registry** guarda cada imagen: en *Artifact
  Registry → repositorio `cloud-run-source-deploy` → Políticas de limpieza* conserva solo las últimas 3.
- **Cloud Scheduler:** 1 job (3 gratuitos). **Secret Manager:** 6 versiones activas gratuitas.
- **Neon (gratuito):** se suspende tras unos minutos sin uso; el mantenimiento horario lo despierta brevemente.
- **Amplify:** compilaciones y tráfico tienen cuota gratuita limitada según tu plan de AWS; revisa *Billing* tras el primer mes.

## 15. Problemas frecuentes

| Síntoma | Causa probable y solución |
|---|---|
| `gcloud run deploy` falla con permisos de Cloud Build o Artifact Registry | A la cuenta `…-compute@developer.gserviceaccount.com` le falta `roles/cloudbuild.builds.builder`; concédelo y repite |
| `403` al abrir la URL de Cloud Run | La política de la organización bloquea `allUsers`; revisa *IAM → política «Domain restricted sharing»* o usa un proyecto sin esa restricción |
| La API arranca y responde 500 al primer request | Neon despertando: reintenta. Si persiste: host sin `-pooler`, `PG_SSL` vacío o contraseña errada (`gcloud run services logs read $SERVICE --region $REGION`) |
| `RuntimeError: JWT_SECRET es obligatorio` en los logs | El secreto `jwt-secret` no está montado o mide menos de 32 caracteres |
| Errores de CORS en el navegador | `CORS_ORIGINS` no coincide exactamente con `WEB_URL` (esquema, subdominio, barra final) |
| El mapa carga pero las llamadas a la API quedan bloqueadas por CSP | `NEXT_PUBLIC_API_URL` estaba mal o vacía **al compilar**; corrígela en Amplify y vuelve a desplegar |
| Subida de fotos falla con CORS o 403 | `cors.json` sin el origen de Amplify, o falta `serviceAccountTokenCreator` sobre la propia cuenta |
| `/internal/mantenimiento` responde 404 | `MANTENIMIENTO_TOKEN` no está montado (la ruta se oculta sin token) |
| `/internal/mantenimiento` responde 401 | El header del job no coincide con el secreto vigente |
| El flujo `deploy-backend` falla al autenticar | Revisa los secretos `GCP_WIF_PROVIDER` / `GCP_SA_EMAIL` y la condición del repositorio en el proveedor de identidad |
