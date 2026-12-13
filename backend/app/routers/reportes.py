import json

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request

from app.Models.ReportesModel import DenunciaRequest, ReporteRequest, VotoRequest
from app.errores import traducir
from app.routers.fotos import adjuntar_urls
from app.security import limiter, usuario_actual, usuario_opcional

router = APIRouter(prefix="/reportes", tags=["reportes"])

_traducir = traducir


@router.post("/crearReporte", status_code=201)
@limiter.limit("20/minute")  # freno grueso por IP; el limite real por usuario esta en la base
async def insertarReporte(
    reporte: ReporteRequest, request: Request, id_usuario: int = Depends(usuario_actual)
):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            id_reporte = await conn.fetchval(
                "SELECT crear_reporte($1,$2,$3,$4,$5)",
                id_usuario,
                json.dumps(reporte.geojson.geometry.model_dump()),
                json.dumps(reporte.geojson.properties),
                reporte.id_incidente,
                reporte.clave,
            )
    except asyncpg.PostgresError as e:
        raise _traducir(e, "Error al enviar el reporte")
    return {"insercion": True, "id_reporte": id_reporte}


@router.get("/loadCategoria")
async def selector(request: Request):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            return await conn.fetch("SELECT * FROM get_categorias()")
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar las categorías")


@router.get("/loadIncidentes/{id}")
async def selector_Incidentes(id: int, request: Request):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            return await conn.fetch("SELECT * FROM get_incidentes_por_categoria($1)", id)
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar los incidentes")


# Importante: "/mios" va antes de "/{id_reporte}".
@router.get("/mios")
async def mis_reportes(request: Request, id_usuario: int = Depends(usuario_actual)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            datos = await conn.fetchval("SELECT mis_reportes($1)", id_usuario)
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar tus reportes")
    return json.loads(datos)


@router.get("/{id_reporte}")
async def detalle(id_reporte: int, request: Request, id_usuario: int | None = Depends(usuario_opcional)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            datos = await conn.fetchval("SELECT reporte_detalle($1,$2)", id_reporte, id_usuario)
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar el reporte")
    if datos is None:
        raise HTTPException(404, "Este reporte ya no está disponible.")
    datos = json.loads(datos)
    async with request.app.state.db_pool.acquire() as conn:
        datos["fotos"] = await adjuntar_urls(conn, datos["fotos"])
    return datos


@router.post("/{id_reporte}/votar")
@limiter.limit("60/minute")
async def votar(id_reporte: int, voto: VotoRequest, request: Request, id_usuario: int = Depends(usuario_actual)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            fila = await conn.fetchrow(
                "SELECT * FROM votar_reporte($1,$2,$3,$4,$5)", id_usuario, id_reporte, voto.tipo, voto.lon, voto.lat
            )
    except asyncpg.PostgresError as e:
        raise _traducir(e, "Error al registrar tu voto")
    return {"estado": fila["estado_final"], "votos_sigue": fila["sigue"], "votos_resuelto": fila["resuelto"]}


@router.post("/{id_reporte}/denunciar", status_code=201)
@limiter.limit("20/minute")
async def denunciar(id_reporte: int, d: DenunciaRequest, request: Request, id_usuario: int = Depends(usuario_actual)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            await conn.fetchval("SELECT denunciar_reporte($1,$2,$3)", id_usuario, id_reporte, d.motivo)
    except asyncpg.PostgresError as e:
        raise _traducir(e, "Error al enviar la denuncia")
    return {"denuncia": True}
