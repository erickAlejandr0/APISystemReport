"""Prediccion de zonas de riesgo (Fase 4). Publico y agregado: solo celdas, nunca reportes ni autores."""
import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response

from app.security import limiter

router = APIRouter(prefix="/prediccion", tags=["prediccion"])


@router.get("/riesgo")
@limiter.limit("60/minute")
async def riesgo(
    request: Request,
    categoria: str | None = Query(None, max_length=80, description="Nombre de la categoria (vacio = todas)"),
    min_riesgo: int = Query(15, ge=1, le=100),
    limit: int = Query(2000, ge=1, le=5000),
):
    """Celdas de ~1 km con su indice de riesgo (0-100) como poligonos GeoJSON. Se recalcula con el mantenimiento."""
    try:
        async with request.app.state.db_pool.acquire() as conn:
            texto = await conn.fetchval("SELECT riesgo_geojson($1, $2, $3)", categoria, min_riesgo, limit)
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar la prediccion")
    # La vista cambia a lo sumo una vez por hora: se puede cachear unos minutos.
    return Response(content=texto, media_type="application/json", headers={"Cache-Control": "public, max-age=300"})
