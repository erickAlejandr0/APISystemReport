"""Verificacion de Cloudflare Turnstile (CAPTCHA invisible) para el registro.

Sin TURNSTILE_SECRET la verificacion se omite (desarrollo local). Con el secreto configurado
es obligatoria: si Cloudflare no responde, el registro falla cerrado (503) y no se salta."""
import os

import httpx
from fastapi import HTTPException

URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def activo() -> bool:
    return bool(os.environ.get("TURNSTILE_SECRET", "").strip())


async def verificar(token: str | None, ip: str | None) -> None:
    secreto = os.environ.get("TURNSTILE_SECRET", "").strip()
    if not secreto:
        return
    if not token:
        raise HTTPException(400, "Completa la verificación de seguridad")
    try:
        async with httpx.AsyncClient(timeout=5) as cliente:
            r = await cliente.post(URL, data={"secret": secreto, "response": token, **({"remoteip": ip} if ip else {})})
            ok = r.status_code == 200 and r.json().get("success") is True
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "No se pudo verificar la seguridad. Intenta de nuevo.")
    if not ok:
        raise HTTPException(400, "La verificación de seguridad falló. Recarga e intenta de nuevo.")
