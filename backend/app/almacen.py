"""Almacen de fotos con URLs firmadas: el navegador sube y lee directo del bucket, la API no
transporta los bytes. Backends: 'gcs' (produccion), 'local' (desarrollo, en disco) o desactivado."""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import time
from pathlib import Path

from app.security import SECRET

BACKEND = os.environ.get("FOTOS_BACKEND", "").strip().lower()
MAX_BYTES = 5 * 1024 * 1024
TIPOS = {"image/jpeg", "image/webp"}
VIGENCIA_SUBIDA = 600       # s
VIGENCIA_LECTURA = 900      # s


def activo() -> bool:
    return BACKEND in ("gcs", "local")


def firma_valida(cabecera: bytes, mime: str) -> bool:
    """El contenido debe ser realmente lo que dice el tipo (el cliente puede mentir)."""
    if mime == "image/jpeg":
        return cabecera[:3] == b"\xff\xd8\xff"
    if mime == "image/webp":
        return cabecera[:4] == b"RIFF" and cabecera[8:12] == b"WEBP"
    return False


# ---------------------------------------------------------------- GCS
class _GCS:
    def __init__(self) -> None:
        from google.cloud import storage  # import perezoso: solo si se usa

        self._cliente = storage.Client()
        self._bucket = self._cliente.bucket(os.environ["GCS_BUCKET"])
        self._cache: dict[str, tuple[float, str]] = {}

    def _extra_firma(self) -> dict:
        """En Cloud Run no hay llave privada: se firma con IAM (signBlob) usando el token de la cuenta."""
        import google.auth.transport.requests as gr
        from google.oauth2 import service_account

        cred = self._cliente._credentials
        if isinstance(cred, service_account.Credentials):
            return {}
        if not cred.valid:
            cred.refresh(gr.Request())
        return {"service_account_email": cred.service_account_email, "access_token": cred.token}

    def _subida(self, clave: str, mime: str) -> dict:
        blob = self._bucket.blob(clave)
        rango = {"x-goog-content-length-range": f"0,{MAX_BYTES}"}
        url = blob.generate_signed_url(
            version="v4", expiration=VIGENCIA_SUBIDA, method="PUT", content_type=mime, headers=dict(rango),  # copia: la libreria le agrega Host
            **self._extra_firma(),
        )
        return {"url": url, "metodo": "PUT", "headers": {"Content-Type": mime, **rango}}

    def _lectura(self, clave: str) -> str:
        ahora = time.time()
        hit = self._cache.get(clave)
        if hit and hit[0] > ahora:
            return hit[1]
        url = self._bucket.blob(clave).generate_signed_url(
            version="v4", expiration=VIGENCIA_LECTURA, method="GET", **self._extra_firma()
        )
        if len(self._cache) > 2000:
            self._cache.clear()
        self._cache[clave] = (ahora + VIGENCIA_LECTURA - 120, url)
        return url

    def _verificar(self, clave: str, mime: str) -> int | None:
        blob = self._bucket.get_blob(clave)
        if blob is None or blob.size is None or blob.size > MAX_BYTES or blob.size < 100:
            return None
        if not firma_valida(blob.download_as_bytes(start=0, end=11), mime):
            return None
        return blob.size

    def _borrar(self, clave: str) -> None:
        blob = self._bucket.blob(clave)
        if blob.exists():
            blob.delete()


# ---------------------------------------------------------------- local (desarrollo)
def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def firmar_token(datos: dict) -> str:
    cuerpo = _b64(json.dumps(datos, separators=(",", ":")).encode())
    sig = _b64(hmac.new(SECRET.encode(), cuerpo.encode(), hashlib.sha256).digest())
    return f"{cuerpo}.{sig}"


def leer_token(token: str) -> dict | None:
    try:
        cuerpo, sig = token.split(".")
        esperado = _b64(hmac.new(SECRET.encode(), cuerpo.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, esperado):
            return None
        datos = json.loads(base64.urlsafe_b64decode(cuerpo + "=" * (-len(cuerpo) % 4)))
        return datos if datos.get("exp", 0) > time.time() else None
    except Exception:
        return None


class _Local:
    def __init__(self) -> None:
        self.dir = Path(os.environ.get("FOTOS_LOCAL_DIR", ".media")).resolve()
        self.base = os.environ.get("FOTOS_PUBLIC_URL", "http://localhost:8080").rstrip("/")

    def ruta(self, clave: str) -> Path:
        p = (self.dir / clave).resolve()
        if self.dir not in p.parents:
            raise ValueError("clave invalida")
        return p

    def _subida(self, clave: str, mime: str) -> dict:
        t = firmar_token({"op": "put", "k": clave, "m": mime, "exp": int(time.time()) + VIGENCIA_SUBIDA})
        return {"url": f"{self.base}/media/{t}", "metodo": "PUT", "headers": {"Content-Type": mime}}

    def _lectura(self, clave: str) -> str:
        mime = "image/webp" if clave.endswith(".webp") else "image/jpeg"
        t = firmar_token({"op": "get", "k": clave, "m": mime, "exp": int(time.time()) + VIGENCIA_LECTURA})
        return f"{self.base}/media/{t}"

    def _verificar(self, clave: str, mime: str) -> int | None:
        p = self.ruta(clave)
        if not p.is_file():
            return None
        tam = p.stat().st_size
        if tam > MAX_BYTES or tam < 100:
            return None
        with p.open("rb") as f:
            return tam if firma_valida(f.read(12), mime) else None

    def _borrar(self, clave: str) -> None:
        self.ruta(clave).unlink(missing_ok=True)


_impl = None


def _get():
    global _impl
    if _impl is None:
        _impl = _GCS() if BACKEND == "gcs" else _Local()
    return _impl


def local() -> "_Local":
    return _get()  # type: ignore[return-value]


async def url_subida(clave: str, mime: str) -> dict:
    return await asyncio.to_thread(_get()._subida, clave, mime)


async def url_lectura(clave: str) -> str:
    return await asyncio.to_thread(_get()._lectura, clave)


async def verificar(clave: str, mime: str) -> int | None:
    """Tamano en bytes si el archivo existe y es una imagen valida; None si no."""
    return await asyncio.to_thread(_get()._verificar, clave, mime)


async def borrar(clave: str) -> None:
    await asyncio.to_thread(_get()._borrar, clave)
