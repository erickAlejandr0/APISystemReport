from pydantic import BaseModel, Field, field_validator

_EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class Usuario(BaseModel):
    nombre: str = Field(min_length=1, max_length=60)
    apellido: str = Field(min_length=1, max_length=60)
    correo: str = Field(max_length=254, pattern=_EMAIL)
    contrasena: str = Field(min_length=8, max_length=72)  # bcrypt ignora lo que pase de 72 bytes
    # Token de Cloudflare Turnstile. Solo se exige si el servidor tiene TURNSTILE_SECRET.
    turnstile: str | None = Field(default=None, max_length=2048)

    @field_validator("nombre", "apellido")
    @classmethod
    def _limpiar(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("No puede estar vacío")
        return v


class UsuarioRegistrado(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=72)
