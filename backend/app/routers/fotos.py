"""Fotos de reportes: el navegador sube directo al almacen con una URL firmada de un solo uso."""
import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app import almacen
from app.errores import traducir
from app.security import limiter, usuario_actual

router = APIRouter(tags=["fotos"])


class FotoRequest(BaseModel):
    tipo: str = "image/jpeg"


def requiere_almacen() -> None:
    if not almacen.activo():
        raise HTTPException(501, "Las fotos no están habilitadas.")


async def adjuntar_urls(conn, fotos: list[dict]) -> list[dict]:
    """Agrega 'url' (firmada, de lectura) a cada foto. La clave del objeto nunca sale de la API."""
    if not fotos or not almacen.activo():
        return []
    filas = await conn.fetch(
        "SELECT id_foto, clave_objeto FROM fotos WHERE id_foto = ANY($1::int[])", [f["id_foto"] for f in fotos]
    )
    claves = {r["id_foto"]: r["clave_objeto"] for r in filas}
    salida = []
    for f in fotos:
        if f["id_foto"] in claves:
            salida.append({**f, "url": await almacen.url_lectura(claves[f["id_foto"]])})
    return salida


@router.post("/reportes/{id_reporte}/fotos", status_code=201)
@limiter.limit("30/minute")
async def reservar_foto(
    id_reporte: int, datos: FotoRequest, request: Request,
    id_usuario: int = Depends(usuario_actual), _=Depends(requiere_almacen),
):
    if datos.tipo not in almacen.TIPOS:
        raise HTTPException(422, "Formato no permitido (usa JPEG o WebP).")
    try:
        async with request.app.state.db_pool.acquire() as conn:
            fila = await conn.fetchrow("SELECT * FROM foto_registrar($1,$2,$3)", id_usuario, id_reporte, datos.tipo)
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo preparar la foto")
    return {"id_foto": fila["id_foto"], "subida": await almacen.url_subida(fila["clave_objeto"], datos.tipo)}


@router.post("/fotos/{id_foto}/confirmar")
@limiter.limit("30/minute")
async def confirmar_foto(
    id_foto: int, request: Request, id_usuario: int = Depends(usuario_actual), _=Depends(requiere_almacen)
):
    async with request.app.state.db_pool.acquire() as conn:
        f = await conn.fetchrow(
            "SELECT clave_objeto, tipo_mime FROM fotos WHERE id_foto=$1 AND id_usuario=$2 AND estado='subiendo'",
            id_foto, id_usuario,
        )
        if f is None:
            raise HTTPException(404, "Foto no disponible.")
        tam = await almacen.verificar(f["clave_objeto"], f["tipo_mime"])
        if tam is None:
            # No llego, es demasiado grande o no es una imagen de verdad: se descarta y se borra.
            await conn.execute("SELECT foto_descartar($1,$2)", id_usuario, id_foto)
            await almacen.borrar(f["clave_objeto"])
            raise HTTPException(422, "La foto no es válida o supera los 5 MB.")
        try:
            estado = await conn.fetchval("SELECT foto_confirmar($1,$2,$3)", id_usuario, id_foto, tam)
        except asyncpg.PostgresError as e:
            raise traducir(e, "No se pudo guardar la foto")
    return {"estado": estado}
