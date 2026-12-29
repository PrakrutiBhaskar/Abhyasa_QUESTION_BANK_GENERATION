"""Run a trivial query against the production database so Supabase's
free-tier inactivity pause never triggers.

Usage:  DATABASE_URL=postgresql+asyncpg://... python scripts/keep_db_alive.py
"""
import asyncio
import os
import sys
from urllib.parse import urlsplit, urlunsplit

import asyncpg


def to_dsn(url: str) -> str:
    """SQLAlchemy-style URL -> plain asyncpg DSN (no ?ssl=... query; SSL is set below)."""
    url = url.strip().strip('"').strip("'")
    for prefix in ("postgresql+asyncpg://", "postgres://"):
        if url.startswith(prefix):
            url = "postgresql://" + url[len(prefix):]
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


async def main() -> int:
    url = os.environ.get("DATABASE_URL", "")
    if not url.strip():
        print("DATABASE_URL is not set", file=sys.stderr)
        return 1
    conn = await asyncpg.connect(to_dsn(url), ssl="require", timeout=30)
    try:
        value = await conn.fetchval("SELECT 1")
        print(f"keep-alive OK (SELECT 1 -> {value})")
    finally:
        await conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
