import json
from datetime import datetime, timezone
from typing import Optional

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request

router = APIRouter(prefix="/capas", tags=["capas"])

VISTAS = {
    "provincias": "v_provincias_geojson",
    "reportes": "vista_reportes_geojson",
}


@router.get("/{capa}")
async def get_mapa(
    capa: str,
    request: Request,
    since: Optional[datetime] = Query(None, description="Solo reportes creados después de este instante (ISO 8601)"),
    limit: int = Query(2000, ge=1, le=5000),
):
    if capa not in VISTAS:
        raise HTTPException(404, f"Capa inválida. Opciones: {list(VISTAS.keys())}")
    if since is not None and since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    try:
        async with request.app.state.db_pool.acquire() as conn:
            if capa == "reportes":
                geojson = await conn.fetchval("SELECT reportes_geojson($1, $2)", since, limit)
            else:
                geojson = await conn.fetchval(f"SELECT geojson FROM {VISTAS[capa]}")
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar la capa")
    return json.loads(geojson) if geojson else None
