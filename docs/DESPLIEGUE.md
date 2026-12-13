# Despliegue (pasos que hace Erick en cada consola)

Sustituye los valores entre `<...>`. No pegues secretos en el chat, en commits ni en logs.

## 1. Neon (base de datos)

```bash
export DATABASE_URL='<cadena de conexión de Neon, con -pooler y sslmode=require>'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed/02_provincias.sql
psql "$DATABASE_URL" -At -c "SELECT count(*) FROM provincias"   # 14
```

## 2. Cloud Run (primer despliegue)

Crea antes una alerta de presupuesto de USD 1 en Facturación. Guarda los secretos en Secret Manager:

```bash
printf '%s' '<contraseña de Neon>' | gcloud secrets create pg-pass --data-file=-
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create jwt-secret --data-file=-
```

```bash
gcloud run deploy apisystemreport-api \
  --source backend \
  --region us-east1 \
  --allow-unauthenticated \
  --min-instances 0 --max-instances 2 \
  --set-env-vars "PG_HOST=<host-pooler-neon>,PG_PORT=5432,PG_DB=neondb,PG_USER=<usuario>,PG_SSL=require,CORS_ORIGINS=https://<dominio-amplify>" \
  --set-secrets "PG_PASS=pg-pass:latest,JWT_SECRET=jwt-secret:latest"
# Opcional (CAPTCHA del registro): añade el secreto de Turnstile como secreto de Secret Manager y
# pásalo con TURNSTILE_SECRET=turnstile-secret:latest en --set-secrets. En Amplify define NEXT_PUBLIC_TURNSTILE_SITE_KEY.
```

La cuenta de servicio de Cloud Run necesita el rol `Secret Manager Secret Accessor`.
Verifica `https://<url>/docs` y `GET /capas/provincias`.

## 2b. Fotos y panel de administración (Fase 2)

**Neon:** vuelve a aplicar el esquema (es idempotente) y crea tu usuario admin tras registrarte en la app:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema/02_tables.sql -f database/schema/03_functions.sql \
  -f database/schema/04_views.sql -f database/schema/05_admin.sql
psql "$DATABASE_URL" -c "UPDATE usuarios SET rol='admin' WHERE lower(correo)=lower('<tu-correo>')"
```

**Bucket privado de fotos (Google Cloud Storage):**

```bash
gcloud storage buckets create gs://<bucket-fotos> --location us-east1 --uniform-bucket-level-access --public-access-prevention
# El navegador sube directo con PUT: el bucket debe permitir el origen de Amplify.
cat > cors.json <<'EOF'
[{"origin": ["https://<dominio-amplify>"], "method": ["PUT", "GET"], "responseHeader": ["Content-Type", "x-goog-content-length-range"], "maxAgeSeconds": 3600}]
EOF
gcloud storage buckets update gs://<bucket-fotos> --cors-file=cors.json
```

La cuenta de servicio de Cloud Run necesita `Storage Object Admin` sobre ese bucket y poder firmar con su propia identidad
(sin llaves): concédele `Service Account Token Creator` **sobre sí misma**.

```bash
SA=<cuenta-de-servicio-de-cloud-run>@<proyecto>.iam.gserviceaccount.com
gcloud storage buckets add-iam-policy-binding gs://<bucket-fotos> --member "serviceAccount:$SA" --role roles/storage.objectAdmin
gcloud iam service-accounts add-iam-policy-binding $SA --member "serviceAccount:$SA" --role roles/iam.serviceAccountTokenCreator
gcloud run services update apisystemreport-api --region us-east1 --update-env-vars "FOTOS_BACKEND=gcs,GCS_BUCKET=<bucket-fotos>"
```

Las URLs firmadas duran 10 min (subida) y 15 min (lectura); el archivo no puede pasar de 5 MB. Sin `FOTOS_BACKEND` las fotos quedan desactivadas (501) y el resto funciona igual.

## 2c. Instituciones, envíos y mantenimiento programado (Fase 3)

**Neon:** aplica el esquema completo otra vez (idempotente):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema/02_tables.sql -f database/schema/03_functions.sql \
  -f database/schema/04_views.sql -f database/schema/05_admin.sql -f database/schema/06_derivaciones.sql \
  -f database/schema/07_prediccion.sql
```

**Cloud Run:** define el token del mantenimiento y la URL del frontend (opcional: SMTP para instituciones por correo).

```bash
TOKEN=$(openssl rand -hex 32)   # guárdalo: lo necesita el Scheduler
gcloud run services update apisystemreport-api --region us-east1 \
  --update-env-vars "MANTENIMIENTO_TOKEN=$TOKEN,FRONTEND_URL=https://<dominio-amplify>"
```

**Cloud Scheduler** (cada hora; Neon se duerme entre llamadas, así que no conviene ir más rápido; los 3 primeros jobs son gratis):

```bash
URL=$(gcloud run services describe apisystemreport-api --region us-east1 --format 'value(status.url)')
gcloud scheduler jobs create http mantenimiento-reportes --location us-east1 --schedule "0 * * * *" \
  --uri "$URL/internal/mantenimiento" --http-method POST --headers "Authorization=Bearer $TOKEN" --attempt-deadline 180s
```

El mantenimiento marca como vencidos los reportes cuya vigencia terminó, encola los envíos según las reglas, retira las
subidas de fotos abandonadas y despacha la cola (reintentos con espera de 5, 10, 20… min; tras 6 fallos queda `fallido` y
un admin puede reintentarlo). También puede lanzarse a mano con «Ejecutar mantenimiento» en **/admin → Derivaciones**.

**Instituciones:** se crean en `/admin → Derivaciones` con un canal `webhook` (solo `https://`; se bloquean destinos en red
privada) o `correo` (requiere `SMTP_*`). Cada webhook recibe un `POST` JSON y, si tiene secreto, la cabecera
`X-Reportes-Firma: sha256=<hmac>` calculada como `HMAC_SHA256(secreto, X-Reportes-Timestamp + "." + cuerpo)`. Responde `2xx` para confirmar;
cualquier otra respuesta se reintenta.

## 2d. Predicción de riesgo (Fase 4)

Solo requiere aplicar `database/schema/07_prediccion.sql` en Neon (incluido en el comando de la sección 2c; es idempotente) y
redesplegar. La vista `riesgo_celdas` se recalcula en cada ejecución del mantenimiento (cada hora), así que no hay un job
adicional. Se puede forzar en **/admin → Predicción → Recalcular ahora**. En el mapa, el botón **🔥 Riesgo** pinta las celdas.

El modelo es deliberadamente simple y explicable (celdas de ~1 km, peso por reciente y confiable, focos con DBSCAN). El panel
incluye una *retroprueba* que compara sus aciertos contra el azar; hace falta historial (≥ 10 celdas de hace 30 días) para que
muestre un resultado.

## 3. Amplify (frontend)

Conecta el repo, directorio raíz `frontend`, framework Next.js. Variable de entorno:
`NEXT_PUBLIC_API_URL=https://<url-de-cloud-run>`. Después añade el dominio de Amplify a `CORS_ORIGINS`:

```bash
gcloud run services update apisystemreport-api --region us-east1 \
  --update-env-vars "CORS_ORIGINS=https://<dominio-amplify>"
```

## 4. GitHub Actions con Workload Identity Federation

```bash
PROJECT_ID=<id-proyecto>; PROJECT_NUM=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
REPO=erickAlejandr0/APISystemReport

gcloud iam service-accounts create gh-deployer --display-name "GitHub deployer"
SA=gh-deployer@$PROJECT_ID.iam.gserviceaccount.com
for ROL in roles/run.admin roles/cloudbuild.builds.editor roles/artifactregistry.writer roles/storage.admin roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member "serviceAccount:$SA" --role $ROL
done
gcloud iam service-accounts add-iam-policy-binding \
  $(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')-compute@developer.gserviceaccount.com \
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

Guarda esos dos valores como secretos del repositorio (Settings → Secrets and variables → Actions):
`GCP_WIF_PROVIDER` y `GCP_SA_EMAIL`. Los roles pueden ajustarse si el primer despliegue pide alguno más.
