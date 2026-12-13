import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request

from app import turnstile
from app.Models.usuariosModel import Usuario, UsuarioRegistrado
from app.security import _ip_cliente, crear_token, limiter, usuario_actual

router = APIRouter(prefix="/usuarios", tags=["usuarios"])


@router.post("/registrar", status_code=201)
@limiter.limit("5/hour")
async def registrar_usuario(usuario: Usuario, request: Request):
    await turnstile.verificar(usuario.turnstile, _ip_cliente(request))
    try:
        async with request.app.state.db_pool.acquire() as conn:
            id_usuario = await conn.fetchval(
                "SELECT registrar_usuario($1,$2,$3,$4)",
                usuario.nombre, usuario.apellido, usuario.correo.strip(), usuario.contrasena,
            )
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "El correo ya está registrado")
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al registrar el usuario")
    return {"registro": True, "id_usuario": id_usuario}


@router.post("/autenticar")
@limiter.limit("10/minute")
async def autenticar_usuario(usuario: UsuarioRegistrado, request: Request):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            fila = await conn.fetchrow(
                "SELECT * FROM autenticar_usuario($1,$2)", usuario.email.strip(), usuario.password
            )
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al autenticar")
    if fila is None:
        # Mismo mensaje exista o no el correo: no revela cuentas.
        raise HTTPException(401, "Correo o contraseña incorrectos")
    if fila["baneado"]:
        raise HTTPException(403, "Tu cuenta está restringida")
    datos = {k: v for k, v in dict(fila).items() if k != "baneado"}
    return {"access_token": crear_token(fila["id_usuario"]), "token_type": "bearer", "usuario": datos}


@router.get("/me")
async def perfil(request: Request, id_usuario: int = Depends(usuario_actual)):
    try:
        async with request.app.state.db_pool.acquire() as conn:
            fila = await conn.fetchrow(
                """SELECT id_usuario, nombre, apellido, correo, rol, reputacion,
                          nivel_reputacion(reputacion) AS nivel, baneado
                   FROM usuarios WHERE id_usuario = $1""",
                id_usuario,
            )
    except asyncpg.PostgresError:
        raise HTTPException(500, "Error al cargar el perfil")
    if fila is None or fila["baneado"]:
        raise HTTPException(401, "Sesión inválida o expirada")
    return {k: v for k, v in dict(fila).items() if k != "baneado"}
