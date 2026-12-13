#!/usr/bin/env bash
# Prepara una base desde cero (o la actualiza): esquema, catalogo y provincias, en orden y con ON_ERROR_STOP.
# Uso:
#   database/aplicar.sh "$DATABASE_URL"            # esquema + seeds base (Neon / produccion)
#   database/aplicar.sh reportes --demo            # ademas, usuarios y reportes de ejemplo (SOLO base local)
# Es idempotente: se puede repetir para actualizar. Requiere psql.
set -euo pipefail

destino="${1:?Uso: aplicar.sh <cadena-de-conexion|nombre-de-base> [--demo]}"
demo="${2:-}"
dir="$(cd "$(dirname "$0")" && pwd)"

for f in "$dir"/schema/0*.sql "$dir"/seed/0*.sql; do
  echo "→ $(basename "$f")"
  psql "$destino" -v ON_ERROR_STOP=1 -q -f "$f"
done

if [[ "$demo" == "--demo" ]]; then
  echo "→ dev/01_demo.sql (solo desarrollo)"
  PGOPTIONS="-c app.permitir_demo=on" psql "$destino" -v ON_ERROR_STOP=1 -q -f "$dir/seed/dev/01_demo.sql"
fi

psql "$destino" -At -c "SELECT 'provincias: ' || (SELECT count(*) FROM provincias) || ', categorias: ' || (SELECT count(*) FROM categorias) || ', incidentes: ' || (SELECT count(*) FROM incidentes)"
