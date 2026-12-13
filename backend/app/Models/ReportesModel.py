import json
import re
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

# Caja que contiene a Panama (con margen). El servidor valida despues con las provincias.
LON_MIN, LON_MAX = -83.3, -77.0
LAT_MIN, LAT_MAX = 7.0, 9.9

MAX_CLAVES = 5
MAX_TEXTO = 280
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class GeoJSONGeometry(BaseModel):
    type: Literal["Point"]
    coordinates: list[float] = Field(min_length=2, max_length=2)

    @field_validator("coordinates")
    @classmethod
    def _en_panama(cls, v: list[float]) -> list[float]:
        lon, lat = v
        if not (LON_MIN <= lon <= LON_MAX and LAT_MIN <= lat <= LAT_MAX):
            raise ValueError("La ubicación está fuera de Panamá")
        return v


class GeoJSONFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    properties: dict = Field(default_factory=dict)
    geometry: GeoJSONGeometry

    @field_validator("properties")
    @classmethod
    def _limpiar(cls, v: dict) -> dict:
        """Solo texto corto, pocas claves y sin caracteres de control."""
        if len(v) > MAX_CLAVES:
            raise ValueError(f"Máximo {MAX_CLAVES} propiedades")
        limpio = {}
        for k, val in v.items():
            if not isinstance(k, str) or not (1 <= len(k) <= 40):
                raise ValueError("Nombre de propiedad inválido")
            if not isinstance(val, (str, int, float, bool)) and val is not None:
                raise ValueError("Las propiedades solo admiten texto, números o booleanos")
            if isinstance(val, str):
                val = _CONTROL.sub("", val).strip()
                if len(val) > MAX_TEXTO:
                    raise ValueError(f"Texto demasiado largo (máximo {MAX_TEXTO})")
            limpio[_CONTROL.sub("", k)] = val
        if len(json.dumps(limpio)) > 1024:
            raise ValueError("Propiedades demasiado grandes")
        return limpio


class ReporteRequest(BaseModel):
    geojson: GeoJSONFeature
    id_incidente: int = Field(gt=0)
    # Opcional: el cliente la genera una vez por reporte. Si reintenta (p. ej. tras perder la senal),
    # el servidor devuelve el mismo reporte en vez de crear un duplicado.
    clave: UUID | None = None


class VotoRequest(BaseModel):
    tipo: Literal["sigue", "resuelto"]
    # Posicion actual del usuario: el servidor exige estar cerca del reporte.
    lon: float = Field(ge=LON_MIN, le=LON_MAX)
    lat: float = Field(ge=LAT_MIN, le=LAT_MAX)


class DenunciaRequest(BaseModel):
    motivo: Literal["falso", "duplicado", "ofensivo", "otro"]
