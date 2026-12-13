"""JWT de vida corta y limitador de frecuencia por IP."""
import os
import time

import jwt
from dotenv import load_dotenv
from pathlib import Path
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from slowapi import Limiter

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

ALGORITMO = "HS256"
EXPIRA_MIN = int(os.environ.get("JWT_EXPIRE_MIN", "60"))

_secret = os.environ.get("JWT_SECRET", "")
if len(_secret) < 32 or _secret.startswith("cambia-esto"):
    raise RuntimeError("JWT_SECRET es obligatorio: minimo 32 caracteres y distinto del valor de ejemplo")
SECRET = _secret


def crear_token(id_usuario: int) -> str:
    ahora = int(time.time())
    return jwt.encode(
        {"sub": str(id_usuario), "iat": ahora, "exp": ahora + EXPIRA_MIN * 60},
        SECRET,
        algorithm=ALGORITMO,
    )


_bearer = HTTPBearer(auto_error=False)


async def usuario_actual(cred: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> int:
    """Devuelve el id_usuario del token. El cliente nunca lo envia en el cuerpo."""
    if cred is None:
        raise HTTPException(401, "Inicia sesión para continuar", headers={"WWW-Authenticate": "Bearer"})
    try:
        datos = jwt.decode(cred.credentials, SECRET, algorithms=[ALGORITMO], options={"require": ["exp", "sub"]})
        return int(datos["sub"])
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(401, "Sesión inválida o expirada", headers={"WWW-Authenticate": "Bearer"})


async def usuario_opcional(cred: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> int | None:
    """Como usuario_actual, pero sin token (o con uno invalido) la peticion sigue siendo anonima."""
    if cred is None:
        return None
    try:
        return int(jwt.decode(cred.credentials, SECRET, algorithms=[ALGORITMO], options={"require": ["exp", "sub"]})["sub"])
    except (jwt.PyJWTError, ValueError):
        return None


def requiere_rol(*roles: str):
    """Dependencia que exige uno de los roles. El rol se lee de la BASE en cada peticion (no del
    token): quitar un rol o banear a alguien surte efecto de inmediato."""

    async def dependencia(request: Request, id_usuario: int = Depends(usuario_actual)) -> dict:
        async with request.app.state.db_pool.acquire() as conn:
            fila = await conn.fetchrow(
                "SELECT id_usuario, rol, baneado FROM usuarios WHERE id_usuario = $1", id_usuario
            )
        if fila is None or fila["baneado"]:
            raise HTTPException(403, "Cuenta restringida")
        if fila["rol"] not in roles:
            raise HTTPException(403, "No tienes permiso para esta acción")
        return dict(fila)

    return dependencia


def _ip_cliente(request: Request) -> str:
    # En Cloud Run el balanceador AÑADE la IP real al final de X-Forwarded-For;
    # las entradas anteriores las puede falsear el cliente.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[-1].strip()
    return request.client.host if request.client else "desconocida"


# En memoria: limita por instancia (suficiente como freno de fuerza bruta; el limite
# de reportes por usuario es global y vive en la base de datos).
limiter = Limiter(key_func=_ip_cliente)
