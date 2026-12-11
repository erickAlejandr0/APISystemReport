
import os
from pathlib import Path

import asyncpg
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DB_CONFIG = {
    "user": os.environ["PG_USER"],
    "password": os.environ["PG_PASS"],
    "database": os.environ["PG_DB"],
    "host": os.environ["PG_HOST"],
    "port": os.environ["PG_PORT"],
}

# Neon exige SSL. En local se puede dejar PG_SSL vacio o poner "disable".
_ssl = os.environ.get("PG_SSL", "").strip().lower()
if _ssl and _ssl != "disable":
    DB_CONFIG["ssl"] = _ssl


async def init_db():
    return await asyncpg.create_pool(
        min_size=1,
        max_size=5,
        # Necesario con el endpoint con pooler (PgBouncer) de Neon.
        statement_cache_size=0,
        **DB_CONFIG
    )
