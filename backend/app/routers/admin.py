"""Panel de administracion: solo moderadores y administradores (rol leido de la BD en cada peticion)."""
import json
from typing import Literal

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app import envios, mantenimiento
from app.errores import traducir
from app.routers.fotos import adjuntar_urls
from app.security import limiter, requiere_rol

router = APIRouter(prefix="/admin", tags=["admin"])

moderador = requiere_rol("moderador", "admin")
solo_admin = requiere_rol("admin")


class EstadoRequest(BaseModel):
    estado: Literal["activo", "resuelto", "rechazado"]
    nota: str | None = Field(default=None, max_length=500)


class ModerarFotoRequest(BaseModel):
    accion: Literal["aprobar", "retirar"]
    nota: str | None = Field(default=None, max_length=500)


class UsuarioRequest(BaseModel):
    rol: Literal["ciudadano", "moderador", "admin"] | None = None
    baneado: bool | None = None


class InstitucionRequest(BaseModel):
    nombre: str = Field(min_length=2, max_length=120)
    canal: Literal["webhook", "correo"]
    destino: str = Field(min_length=5, max_length=500)
    secreto: str | None = Field(default=None, max_length=200)   # None = sin cambio, "" = quitar
    activo: bool = True


class ReglaRequest(BaseModel):
    id_categoria: int | None = None
    id_provincia: int | None = None
    min_confianza: int = Field(default=0, ge=0, le=100)
    activo: bool = True


class AccionEnvioRequest(BaseModel):
    accion: Literal["reintentar", "cancelar"]


async def _json(request: Request, sql: str, *args, error: str):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            dato = await conn.fetchval(sql, *args)
            return None if dato is None else json.loads(dato)
    except asyncpg.PostgresError as e:
        raise traducir(e, error)


@router.get("/resumen")
@limiter.limit("60/minute")
async def resumen(request: Request, _=Depends(moderador)):
    return await _json(request, "SELECT admin_resumen()", error="Error al cargar el resumen")


@router.get("/reportes")
@limiter.limit("120/minute")
async def reportes(
    request: Request, _=Depends(moderador),
    estado: Literal["vigente", "activo", "en_revision", "resuelto", "expirado", "rechazado"] | None = None,
    denunciados: bool = False, q: str | None = Query(default=None, max_length=100),
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
):
    return await _json(request, "SELECT admin_reportes($1,$2,$3,$4,$5)", estado, denunciados, q, limit, offset,
                       error="Error al cargar los reportes")


@router.get("/reportes/{id_reporte}")
@limiter.limit("120/minute")
async def reporte(id_reporte: int, request: Request, _=Depends(moderador)):
    datos = await _json(request, "SELECT admin_reporte_detalle($1)", id_reporte, error="Error al cargar el reporte")
    if datos is None:
        raise HTTPException(404, "Reporte no encontrado.")
    async with request.app.state.db_pool.acquire() as conn:
        # El moderador ve todas las fotos, incluso las retiradas, para poder revisarlas.
        datos["fotos"] = await adjuntar_urls(conn, datos["fotos"])
    return datos


@router.post("/reportes/{id_reporte}/estado")
@limiter.limit("60/minute")
async def cambiar_estado(id_reporte: int, d: EstadoRequest, request: Request, actor: dict = Depends(moderador)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            estado = await conn.fetchval(
                "SELECT admin_set_estado_reporte($1,$2,$3,$4)", actor["id_usuario"], id_reporte, d.estado, d.nota
            )
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo cambiar el estado")
    return {"estado": estado}


@router.get("/fotos")
@limiter.limit("120/minute")
async def fotos(
    request: Request, _=Depends(moderador),
    estado: Literal["pendiente", "visible", "retirada"] | None = "pendiente",
    limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
):
    lista = await _json(request, "SELECT admin_fotos($1,$2,$3)", estado, limit, offset, error="Error al cargar las fotos")
    from app import almacen

    if almacen.activo():
        for f in lista:
            f["url"] = await almacen.url_lectura(f["clave_objeto"])
    for f in lista:
        del f["clave_objeto"]
    return lista


@router.post("/fotos/{id_foto}/moderar")
@limiter.limit("120/minute")
async def moderar_foto(id_foto: int, d: ModerarFotoRequest, request: Request, actor: dict = Depends(moderador)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            estado = await conn.fetchval(
                "SELECT admin_moderar_foto($1,$2,$3,$4)", actor["id_usuario"], id_foto, d.accion, d.nota
            )
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo moderar la foto")
    return {"estado": estado}


@router.get("/usuarios")
@limiter.limit("120/minute")
async def usuarios(
    request: Request, _=Depends(moderador), q: str | None = Query(default=None, max_length=100),
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
):
    return await _json(request, "SELECT admin_usuarios($1,$2,$3)", q, limit, offset, error="Error al cargar los usuarios")


@router.post("/usuarios/{id_usuario}")
@limiter.limit("60/minute")
async def editar_usuario(id_usuario: int, d: UsuarioRequest, request: Request, actor: dict = Depends(moderador)):
    if d.rol is None and d.baneado is None:
        raise HTTPException(422, "Indica qué cambiar.")
    return await _json(request, "SELECT admin_set_usuario($1,$2,$3,$4)", actor["id_usuario"], id_usuario, d.rol, d.baneado,
                       error="No se pudo modificar al usuario")


@router.get("/auditoria")
@limiter.limit("60/minute")
async def auditoria(
    request: Request, _=Depends(solo_admin), limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)
):
    return await _json(request, "SELECT admin_auditoria($1,$2)", limit, offset, error="Error al cargar la auditoría")


# --- Fase 3: instituciones, reglas de ruteo y cola de envios (solo admin) ---------------------

@router.get("/instituciones")
@limiter.limit("60/minute")
async def instituciones(request: Request, _=Depends(solo_admin)):
    return await _json(request, "SELECT admin_instituciones()", error="Error al cargar las instituciones")


async def _guardar_institucion(request: Request, actor: dict, d: InstitucionRequest, id_institucion: int | None):
    motivo = envios.destino_valido(d.canal, d.destino.strip())
    if motivo:
        raise HTTPException(422, motivo)
    try:
        async with request.app.state.db_pool.acquire() as conn:
            nuevo = await conn.fetchval(
                "SELECT admin_guardar_institucion($1,$2,$3,$4,$5,$6,$7)",
                actor["id_usuario"], id_institucion, d.nombre, d.canal, d.destino, d.secreto, d.activo,
            )
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "Ya existe una institución con ese nombre.")
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo guardar la institución")
    return {"id_institucion": nuevo}


@router.post("/instituciones", status_code=201)
@limiter.limit("30/minute")
async def crear_institucion(d: InstitucionRequest, request: Request, actor: dict = Depends(solo_admin)):
    return await _guardar_institucion(request, actor, d, None)


@router.put("/instituciones/{id_institucion}")
@limiter.limit("30/minute")
async def editar_institucion(id_institucion: int, d: InstitucionRequest, request: Request, actor: dict = Depends(solo_admin)):
    return await _guardar_institucion(request, actor, d, id_institucion)


async def _guardar_regla(request: Request, actor: dict, d: ReglaRequest, id_institucion: int, id_regla: int | None):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            nuevo = await conn.fetchval(
                "SELECT admin_guardar_regla($1,$2,$3,$4,$5,$6,$7)",
                actor["id_usuario"], id_regla, id_institucion, d.id_categoria, d.id_provincia, d.min_confianza, d.activo,
            )
    except asyncpg.ForeignKeyViolationError:
        raise HTTPException(422, "Categoría o provincia inexistente.")
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo guardar la regla")
    return {"id_regla": nuevo}


@router.post("/instituciones/{id_institucion}/reglas", status_code=201)
@limiter.limit("30/minute")
async def crear_regla(id_institucion: int, d: ReglaRequest, request: Request, actor: dict = Depends(solo_admin)):
    return await _guardar_regla(request, actor, d, id_institucion, None)


@router.put("/instituciones/{id_institucion}/reglas/{id_regla}")
@limiter.limit("30/minute")
async def editar_regla(id_institucion: int, id_regla: int, d: ReglaRequest, request: Request, actor: dict = Depends(solo_admin)):
    return await _guardar_regla(request, actor, d, id_institucion, id_regla)


@router.post("/reglas/{id_regla}/borrar")
@limiter.limit("30/minute")
async def borrar_regla(id_regla: int, request: Request, actor: dict = Depends(solo_admin)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            await conn.execute("SELECT admin_borrar_regla($1,$2)", actor["id_usuario"], id_regla)
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo borrar la regla")
    return {"borrada": True}


@router.get("/envios")
@limiter.limit("60/minute")
async def lista_envios(
    request: Request, _=Depends(solo_admin),
    estado: Literal["pendiente", "enviado", "fallido", "cancelado"] | None = None,
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
):
    return await _json(request, "SELECT admin_envios($1,$2,$3)", estado, limit, offset, error="Error al cargar los envíos")


@router.post("/envios/{id_envio}")
@limiter.limit("60/minute")
async def accion_envio(id_envio: int, d: AccionEnvioRequest, request: Request, actor: dict = Depends(solo_admin)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            estado = await conn.fetchval("SELECT admin_accion_envio($1,$2,$3)", actor["id_usuario"], id_envio, d.accion)
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo actualizar el envío")
    return {"estado": estado}


@router.post("/mantenimiento")
@limiter.limit("30/minute")
async def ejecutar_mantenimiento(request: Request, _=Depends(solo_admin)):
    """Lo mismo que hace Cloud Scheduler, a demanda (vence reportes, enruta y despacha la cola)."""
    try:
        return await mantenimiento.ejecutar(request.app.state.db_pool)
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo ejecutar el mantenimiento")


# --- Fase 4: prediccion de riesgo (moderador y admin ven; solo admin recalcula) ----------------

@router.get("/prediccion")
@limiter.limit("30/minute")
async def prediccion(request: Request, categoria: str | None = Query(None, max_length=80), _=Depends(moderador)):
    return await _json(request, "SELECT admin_prediccion($1)", categoria, error="Error al cargar la predicción")


@router.post("/prediccion/refrescar")
@limiter.limit("10/minute")
async def refrescar_prediccion(request: Request, actor=Depends(solo_admin)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            filas = await conn.fetchval("SELECT admin_refrescar_riesgo($1)", actor["id_usuario"])
    except asyncpg.PostgresError as e:
        raise traducir(e, "No se pudo recalcular el riesgo")
    return {"filas": filas}
