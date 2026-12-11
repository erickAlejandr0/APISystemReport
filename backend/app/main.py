import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from app.routers import capas, reportes,usuarios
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


# Configuración CORS
CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Comprime las capas GeoJSON grandes
app.add_middleware(GZipMiddleware, minimum_size=1000)


# Incluir routers
app.include_router(capas.router)
app.include_router(reportes.router)
app.include_router(usuarios.router)

