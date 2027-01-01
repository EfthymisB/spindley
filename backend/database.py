import os

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker
from models import Base

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise ValueError("DATABASE_URL environment variable must be set")

# Only echo SQL in verbose mode
VERBOSE_LOGGING = os.getenv("VERBOSE_LOGGING", "false").lower() == "true"

engine = create_async_engine(DATABASE_URL, echo=VERBOSE_LOGGING, hide_parameters=True)
async_session_maker = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def migrate_schema():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        from totp_storage import seal, unseal
        await conn.execute(text("ALTER TABLE users ALTER COLUMN totp_secret TYPE TEXT"))
        rows = await conn.execute(text(
            "SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL FOR UPDATE"
        ))
        for uid, stored in rows:
            if stored.startswith("v1."):
                unseal(uid, stored)
            else:
                await conn.execute(text("UPDATE users SET totp_secret=:seed WHERE id=:uid"),
                                   {"seed": seal(uid, stored), "uid": uid})
        await conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(50), "
            "ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'available', "
            "ADD COLUMN IF NOT EXISTS presence VARCHAR(10) NOT NULL DEFAULT 'everyone', "
            "ADD COLUMN IF NOT EXISTS ban VARCHAR(10)"
        ))
        await conn.execute(text("ALTER TABLE room_members ADD COLUMN IF NOT EXISTS background VARCHAR(30)"))
        await conn.execute(text(
            "ALTER TABLE push_devices ADD COLUMN IF NOT EXISTS previews BOOLEAN NOT NULL DEFAULT false"))
        await conn.execute(text("ALTER TABLE messages ADD COLUMN IF NOT EXISTS poll_data JSONB"))
        await conn.execute(text(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS media_compressed BOOLEAN NOT NULL DEFAULT false, "
            "ADD COLUMN IF NOT EXISTS encrypted_filename TEXT, "
            "ADD COLUMN IF NOT EXISTS album_id VARCHAR(36)"
        ))
        await conn.execute(text(
            "ALTER TABLE feedback ADD COLUMN IF NOT EXISTS state VARCHAR(10) NOT NULL DEFAULT 'todo'"))
        # Early attachment records had no size or timestamp.
        await conn.execute(text(
            "ALTER TABLE attachments ADD COLUMN IF NOT EXISTS byte_size INTEGER NOT NULL DEFAULT 0, "
            "ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP"
        ))
        # Messages reference rooms by name. Never allow two rooms to share history.
        await conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_name ON rooms (name)"
        ))


async def get_session():
    async with async_session_maker() as session:
        yield session


async def init_db():
    if os.getenv("AUTO_CREATE_SCHEMA", os.getenv("DEV_MODE", "false")).lower() == "true":
        await migrate_schema()
        return
    # The production runtime role has no DDL privileges.
    async with engine.connect() as conn:
        from totp_storage import unseal
        for uid, seed in await conn.execute(text(
            "SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL"
        )):
            unseal(uid, seed)
        for table in Base.metadata.sorted_tables:
            await conn.execute(table.select().limit(0))
        if not await conn.scalar(text(
            "SELECT EXISTS (SELECT 1 FROM pg_index WHERE indrelid = 'rooms'::regclass "
            "AND indisunique AND indisvalid AND indpred IS NULL AND indnkeyatts = 1 "
            "AND indkey[0] = (SELECT attnum FROM pg_attribute "
            "WHERE attrelid = 'rooms'::regclass AND attname = 'name'))"
        )):
            raise RuntimeError("Room uniqueness check failed. Run the schema migration.")


if __name__ == "__main__":
    import asyncio
    asyncio.run(migrate_schema())
