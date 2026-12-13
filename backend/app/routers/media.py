"""Solo para desarrollo (FOTOS_BACKEND=local): hace de 'bucket' con URLs firmadas por HMAC."""
from fastapi import APIRouter, HTTPException, Request, Response

from app import almacen

router = APIRouter(prefix="/media", tags=["media"], include_in_schema=False)


@router.put("/{token}", status_code=200)
async def subir(token: str, request: Request):
    t = almacen.leer_token(token)
    if not t or t.get("op") != "put":
        raise HTTPException(403, "URL inválida o vencida")
    if request.headers.get("content-type", "").split(";")[0] != t["m"]:
        raise HTTPException(415, "Tipo de contenido distinto al reservado")
    if int(request.headers.get("content-length", "0") or 0) > almacen.MAX_BYTES:
        raise HTTPException(413, "Archivo demasiado grande")
    buf = bytearray()
    async for trozo in request.stream():
        buf += trozo
        if len(buf) > almacen.MAX_BYTES:
            raise HTTPException(413, "Archivo demasiado grande")
    ruta = almacen.local().ruta(t["k"])
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_bytes(bytes(buf))
    return Response(status_code=200)


@router.get("/{token}")
async def leer(token: str):
    t = almacen.leer_token(token)
    if not t or t.get("op") != "get":
        raise HTTPException(403, "URL inválida o vencida")
    ruta = almacen.local().ruta(t["k"])
    if not ruta.is_file():
        raise HTTPException(404, "No existe")
    return Response(ruta.read_bytes(), media_type=t["m"], headers={"Cache-Control": "private, max-age=600"})
