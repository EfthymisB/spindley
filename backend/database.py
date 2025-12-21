import os

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from models import Base

# Windows path format - note the forward slashes still work
DATABASE_URL = "postgresql+asyncpg://chat_admin:Belentamayo1@localhost:5432/chat_app"

# Only echo SQL in verbose mode
VERBOSE_LOGGING = os.getenv("VERBOSE_LOGGING", "false").lower() == "true"

engine = create_async_engine(DATABASE_URL, echo=VERBOSE_LOGGING)
async_session_maker = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def get_session():
    async with async_session_maker() as session:
        yield session
