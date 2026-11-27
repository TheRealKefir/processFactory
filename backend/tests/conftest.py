"""Integration fixtures use an isolated schema in real PostgreSQL only."""

import os
from collections.abc import AsyncIterator
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


@pytest.fixture
async def db_factory() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL не задан: требуется реальный PostgreSQL")
    from alembic import command
    from alembic.config import Config

    from app.main import ALEMBIC_PATH

    schema = "test_" + uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    async with engine.begin() as conn:
        cfg = Config(str(ALEMBIC_PATH))

        def upgrade(connection):
            cfg.attributes["connection"] = connection
            command.upgrade(cfg, "head")

        await conn.run_sync(upgrade)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        await engine.dispose()
        async with admin.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()


@pytest.fixture
async def client(db_factory: async_sessionmaker[AsyncSession]) -> AsyncIterator[AsyncClient]:
    from app.core.config import Settings, get_settings
    from app.core.db import get_db
    from app.main import create_app

    async def db() -> AsyncIterator[AsyncSession]:
        async with db_factory() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_db] = db
    app.dependency_overrides[get_settings] = lambda: Settings(
        RATE_LIMIT_ENABLED=False, RUN_MIGRATIONS_ON_STARTUP=False
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        yield http


async def bootstrap(client: AsyncClient, code: str = "team1") -> dict[str, object]:
    response = await client.post(
        "/api/teams",
        json={
            "team_code": code,
            "team_title": "Техническая команда",
            "leader_login": code + "_leader",
            "password": "test-password-123",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()  # type: ignore[no-any-return]


def bearer(session: dict[str, object]) -> dict[str, str]:
    return {"Authorization": "Bearer " + str(session["access_token"])}
