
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



async def init_db():
    return await asyncpg.create_pool(
        min_size=1,
        max_size=10,
        **DB_CONFIG
    )
