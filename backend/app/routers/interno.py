"""Endpoint para Cloud Scheduler. No es publico: exige MANTENIMIENTO_TOKEN (Authorization: Bearer ...)."""
import hmac
import os

from fastapi import APIRouter, HTTPException, Request

from app import mantenimiento
from app.security import limiter

router = APIRouter(prefix="/internal", tags=["interno"], include_in_schema=False)

TOKEN = os.environ.get("MANTENIMIENTO_TOKEN", "")


@router.post("/mantenimiento")
@limiter.limit("30/minute")
async def ejecutar(request: Request):
    # Sin token configurado la ruta "no existe"; con token, comparacion en tiempo constante.
    if len(TOKEN) < 32:
        raise HTTPException(404, "No encontrado")
    enviado = request.headers.get("authorization", "")
    if not hmac.compare_digest(enviado.encode(), f"Bearer {TOKEN}".encode()):
        raise HTTPException(401, "No autorizado")
    return await mantenimiento.ejecutar(request.app.state.db_pool)
