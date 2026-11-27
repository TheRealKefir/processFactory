"""SQLAlchemy 2.0 async engine, session factory, and declarative base."""

from collections.abc import AsyncIterator

from sqlalchemy import MetaData
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import AsyncAdaptedQueuePool

from app.core.config import get_settings

NAMING_CONVENTION: dict[str, str] = {
    "ix": "%(column_0_label)s_idx",
    "uq": "%(table_name)s_%(column_0_name)s_key",
    "ck": "%(table_name)s_%(constraint_name)s_check",
    "fk": "%(table_name)s_%(column_0_name)s_fkey",
    "pk": "%(table_name)s_pkey",
}


class Base(DeclarativeBase):
    """Base SQLAlchemy 2.0 declarative class for all ORM models."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def build_async_engine(database_url: str | None = None) -> AsyncEngine:
    """Create async SQLAlchemy engine using postgresql+psycopg and AsyncAdaptedQueuePool."""
    settings = get_settings()
    target_url = database_url or settings.DATABASE_URL
    if not target_url.startswith("postgresql+psycopg://"):
        raise ValueError("Требуется строка подключения postgresql+psycopg://")
    return create_async_engine(
        target_url,
        poolclass=AsyncAdaptedQueuePool,
        pool_size=settings.DB_POOL_SIZE,
        max_overflow=settings.DB_MAX_OVERFLOW,
        pool_pre_ping=True,
        echo=settings.DB_ECHO,
    )


engine: AsyncEngine = build_async_engine()
AsyncSessionLocal: async_sessionmaker[AsyncSession] = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_db() -> AsyncIterator[AsyncSession]:
    """Yield an async SQLAlchemy session per HTTP request."""
    async with AsyncSessionLocal() as session:
        yield session
