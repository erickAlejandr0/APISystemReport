"""SQLSTATE propios de la base (database/schema/03_functions.sql y 05_admin.sql) -> HTTP."""
import asyncpg
from fastapi import HTTPException

ERRORES = {
    "PR001": (429, "Has hecho demasiadas acciones en poco tiempo. Intenta de nuevo en unos minutos."),
    "PR002": (409, "Ya reportaste este incidente en este lugar."),
    "PR003": (422, "La ubicación está fuera de Panamá."),
    "PR004": (422, "Incidente inexistente."),
    "PR005": (403, "Tu cuenta está restringida."),
    "PR006": (404, "Este reporte ya no está disponible."),
    "PR007": (422, "Debes estar a menos de 500 m del reporte para hacer esto."),
    "PR008": (422, "No puedes hacer esto sobre tu propio reporte."),
    "PR009": (409, "Ya denunciaste este reporte."),
    "PR010": (429, "Alcanzaste el límite de fotos."),
    "PR011": (403, "Solo quien creó el reporte puede adjuntar fotos."),
    "PR012": (422, "No puedes modificar tu propia cuenta."),
    "PR013": (403, "No tienes permiso para esta acción."),
    "22023": (422, "Valor no válido."),
}


def traducir(e: asyncpg.PostgresError, generico: str) -> HTTPException:
    if e.sqlstate in ERRORES:
        codigo, mensaje = ERRORES[e.sqlstate]
        return HTTPException(codigo, mensaje)
    return HTTPException(500, generico)
