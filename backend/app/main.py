import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from app import almacen
from app.routers import admin, capas, fotos, interno, media, prediccion, reportes, usuarios
from app.security import limiter
from app.DataBase.db import init_db
from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db_pool = await init_db()
    yield
    await app.state.db_pool.close()


app = FastAPI(
    title="API Geoespacial",
    version="1.0",
    lifespan=lifespan
)


app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.middleware("http")
async def cabeceras_seguridad(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store" if request.method != "GET" else response.headers.get("Cache-Control", "no-cache")
    return response


# Configuración CORS
CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

# Comprime las capas GeoJSON grandes
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(SlowAPIMiddleware)


# Incluir routers
app.include_router(capas.router)
app.include_router(reportes.router)
app.include_router(usuarios.router)
app.include_router(fotos.router)
app.include_router(admin.router)
app.include_router(interno.router)
app.include_router(prediccion.router)
if almacen.BACKEND == "local":  # solo desarrollo
    app.include_router(media.router)
