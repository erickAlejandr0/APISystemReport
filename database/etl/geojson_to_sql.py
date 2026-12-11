"""Convierte database/data/provincias.geojson en database/seed/02_provincias.sql (idempotente)."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
data = json.loads((root / "data" / "provincias.geojson").read_text(encoding="utf-8"))

lines = [
    "-- Generado por database/etl/geojson_to_sql.py a partir de Overture Maps. No editar a mano.",
    "-- Fuente: Overture Maps Foundation (division_area, subtype=region). Datos (c) OpenStreetMap contributors (ODbL).",
]
for f in data["features"]:
    p = f["properties"]
    geom = json.dumps(f["geometry"], separators=(",", ":"), ensure_ascii=False)
    nombre = p["nombre"].replace("'", "''")
    lines.append(
        "INSERT INTO provincias (codigo, nombre, geom) VALUES "
        f"('{p['codigo']}', '{nombre}', ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON('{geom}'), 4326))) "
        "ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, geom = EXCLUDED.geom;"
    )
out = root / "seed" / "02_provincias.sql"
out.write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"{len(data['features'])} provincias -> {out} ({out.stat().st_size} bytes)")
