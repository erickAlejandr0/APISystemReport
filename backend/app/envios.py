"""Despacho de reportes a instituciones (outbox con reintentos).

La cola vive en la base (tabla "envios"); aqui solo se envia y se registra el resultado:
  - webhook: POST JSON firmado con HMAC-SHA256 (cabecera X-Reportes-Firma) si la institucion tiene secreto.
  - correo:  SMTP (SMTP_HOST ...). Sin SMTP configurado el intento falla y se reintenta con espera creciente.
Las reservas y los reintentos los gestionan envios_reclamar() / envio_resultado() en la base.
"""
import asyncio
import hashlib
import hmac
import ipaddress
import json
import os
import smtplib
import socket
import time
from email.message import EmailMessage
from urllib.parse import urlparse

import httpx

FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000").rstrip("/")
# Solo desarrollo/pruebas: permite http:// y destinos en red privada o loopback.
PERMITIR_PRIVADOS = os.environ.get("ENVIOS_PERMITIR_PRIVADOS", "").strip().lower() in ("1", "true", "si")
SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASS = os.environ.get("SMTP_PASS", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "") or SMTP_USER
TIMEOUT = 10.0
CONCURRENCIA = 5


class ErrorEnvio(Exception):
    """Fallo de un intento; el mensaje queda en envios.ultimo_error (nunca debe incluir secretos)."""


def url_publica(id_reporte: int) -> str:
    return f"{FRONTEND_URL}/r/{id_reporte}"


def destino_valido(canal: str, destino: str) -> str | None:
    """Devuelve el motivo del rechazo, o None si el destino es aceptable (se usa al guardar la institucion)."""
    if canal == "webhook":
        u = urlparse(destino)
        if not u.hostname or u.username or u.password:
            return "La URL no es válida."
        if u.scheme != "https" and not (PERMITIR_PRIVADOS and u.scheme == "http"):
            return "El webhook debe usar https://."
    elif canal == "correo":
        if "@" not in destino or " " in destino or destino.count("@") != 1 or "." not in destino.split("@")[1]:
            return "El correo no es válido."
    return None


async def _comprobar_destino(url: str) -> None:
    """Evita que un webhook apunte a la red interna o al servidor de metadatos de la nube (SSRF)."""
    host = urlparse(url).hostname
    if not host:
        raise ErrorEnvio("URL inválida")
    if PERMITIR_PRIVADOS:
        return
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        raise ErrorEnvio("No se pudo resolver el dominio")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise ErrorEnvio("Destino no permitido (red privada)")


def _carga(carga: dict, id_envio: int) -> dict:
    return {
        "evento": "reporte.derivado",
        "id_envio": id_envio,
        "reporte": {**carga, "url": url_publica(carga["id_reporte"])},
    }


async def _webhook(cliente: httpx.AsyncClient, fila, carga: dict) -> None:
    await _comprobar_destino(fila["destino"])
    cuerpo = json.dumps(_carga(carga, fila["id_envio"]), ensure_ascii=False, default=str).encode()
    ts = str(int(time.time()))
    cab = {
        "Content-Type": "application/json",
        "User-Agent": "ReportesPanama/1.0",
        "X-Reportes-Evento": "reporte.derivado",
        "X-Reportes-Envio": str(fila["id_envio"]),
        "X-Reportes-Timestamp": ts,
    }
    if fila["secreto"]:
        firma = hmac.new(fila["secreto"].encode(), ts.encode() + b"." + cuerpo, hashlib.sha256).hexdigest()
        cab["X-Reportes-Firma"] = f"sha256={firma}"
    try:
        r = await cliente.post(fila["destino"], content=cuerpo, headers=cab)
    except httpx.TimeoutException:
        raise ErrorEnvio("Tiempo de espera agotado")
    except httpx.HTTPError as e:
        raise ErrorEnvio(f"Error de conexión ({type(e).__name__})")
    if not 200 <= r.status_code < 300:
        raise ErrorEnvio(f"HTTP {r.status_code}")


def _enviar_correo(fila, carga: dict) -> None:
    if not SMTP_HOST or not SMTP_FROM:
        raise ErrorEnvio("SMTP no configurado")
    msg = EmailMessage()
    msg["From"], msg["To"] = SMTP_FROM, fila["destino"]
    msg["Subject"] = f"[Reporte #{carga['id_reporte']}] {carga['incidente']} · {carga.get('provincia') or 'Panamá'}"
    msg.set_content(
        f"Nuevo reporte ciudadano para {fila['institucion']}\n\n"
        f"Incidente: {carga['incidente']} ({carga['categoria']})\n"
        f"Provincia: {carga.get('provincia') or 'sin determinar'}\n"
        f"Descripción: {carga.get('descripcion') or '—'}\n"
        f"Ubicación: {carga['lat']:.5f}, {carga['lon']:.5f} "
        f"(https://www.openstreetmap.org/?mlat={carga['lat']}&mlon={carga['lon']}#map=17/{carga['lat']}/{carga['lon']})\n"
        f"Confianza: {carga['confianza']}/100\n\n"
        f"Detalle público: {url_publica(carga['id_reporte'])}\n"
    )
    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=TIMEOUT) as s:
            s.starttls()
            if SMTP_USER:
                s.login(SMTP_USER, SMTP_PASS)
            s.send_message(msg)
    except (smtplib.SMTPException, OSError) as e:
        raise ErrorEnvio(f"Error SMTP ({type(e).__name__})")


async def _procesar(pool, cliente: httpx.AsyncClient, fila, sem: asyncio.Semaphore, resumen: dict) -> None:
    async with sem:
        carga = json.loads(fila["carga"]) if isinstance(fila["carga"], str) else fila["carga"]
        try:
            if fila["canal"] == "webhook":
                await _webhook(cliente, fila, carga)
            else:
                await asyncio.to_thread(_enviar_correo, fila, carga)
            ok, error = True, None
        except ErrorEnvio as e:
            ok, error = False, str(e)
        except Exception as e:  # un envio roto no debe tumbar al resto
            ok, error = False, f"Error inesperado ({type(e).__name__})"
        async with pool.acquire() as conn:
            await conn.execute("SELECT envio_resultado($1,$2,$3)", fila["id_envio"], ok, error)
        resumen["enviados" if ok else "fallidos"] += 1


async def despachar(pool, limite: int = 20) -> dict:
    """Reserva los envios vencidos y los manda. Devuelve cuantos salieron y cuantos fallaron (se reintentan)."""
    async with pool.acquire() as conn:
        filas = await conn.fetch("SELECT * FROM envios_reclamar($1)", limite)
    resumen = {"enviados": 0, "fallidos": 0}
    if not filas:
        return resumen
    sem = asyncio.Semaphore(CONCURRENCIA)
    # Sin seguir redirecciones: una redireccion podria saltarse la comprobacion de destino.
    async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False) as cliente:
        await asyncio.gather(*(_procesar(pool, cliente, f, sem, resumen) for f in filas))
    return resumen
