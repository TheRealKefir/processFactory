import asyncio
import os
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from httpx import AsyncClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import Settings
from app.main import ALEMBIC_PATH
from app.models.tables import SeedHistory, Team, User
from app.seed.default_data import seed_initial_data
from tests.conftest import bearer, bootstrap
from tests.test_projects_and_validation import update_payload


async def test_simultaneous_project_writes_allow_exactly_one_winner(client: AsyncClient) -> None:
    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    url = f"/api/projects/{project['id']}"
    payload = update_payload(project)
    responses = await asyncio.gather(
        *[
            client.put(url, headers=headers, json={**payload, "name": name})
            for name in ["Первый", "Второй"]
        ]
    )
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert (await client.get(url, headers=headers)).json()["version"] == 2


async def test_invite_race_has_one_winner(client: AsyncClient) -> None:
    session = await bootstrap(client)
    invite = (
        await client.post(
            f"/api/teams/{session['user']['team_id']}/invites",
            headers=bearer(session),
            json={"role": "analyst"},
        )
    ).json()
    responses = await asyncio.gather(
        *[
            client.post(
                "/api/auth/join",
                json={
                    "invite_code": invite["invite_code"],
                    "login": login,
                    "password": "test-password-123",
                },
            )
            for login in ["analyst_a", "analyst_b"]
        ]
    )
    assert sorted(r.status_code for r in responses) == [201, 400]


async def test_migration_roundtrip_and_seed_idempotency() -> None:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL не задан: нужен PostgreSQL")
    schema = "migration_" + uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    cfg = Config(str(ALEMBIC_PATH))
    try:
        async with engine.begin() as connection:

            def upgrade(conn):
                cfg.attributes["connection"] = conn
                command.upgrade(cfg, "head")

            await connection.run_sync(upgrade)
        settings = Settings(DEMO_SEED_PASSWORD="explicit-test-password")
        async with AsyncSession(engine) as db:
            await seed_initial_data(db, settings)
            await db.commit()
            await seed_initial_data(db, settings)
            await db.commit()
            assert await db.scalar(select(func.count()).select_from(Team)) == 2
            assert await db.scalar(select(func.count()).select_from(User)) == 5
            assert await db.scalar(select(func.count()).select_from(SeedHistory)) == 1
            user = await db.scalar(select(User).where(User.login == "team1_leader"))
            assert user.password_hash.startswith("$argon2id$")
            before = user.password_hash
            await seed_initial_data(db, Settings(DEMO_SEED_PASSWORD="different-test-password"))
            await db.commit()
            await db.refresh(user)
            assert user.password_hash == before
        async with engine.begin() as connection:

            def downgrade(conn):
                cfg.attributes["connection"] = conn
                command.downgrade(cfg, "base")

            await connection.run_sync(downgrade)
            count = await connection.scalar(
                text(
                    "SELECT count(*) FROM information_schema.tables WHERE table_schema=:schema "
                    "AND table_name != 'alembic_version'"
                ),
                {"schema": schema},
            )
            assert count == 0
    finally:
        await engine.dispose()
        async with admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()


async def test_lifespan_runs_migration_and_seed_under_external_transaction(monkeypatch) -> None:
    from asgi_lifespan import LifespanManager

    import app.main as main

    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Требуется реальный PostgreSQL")
    schema = "startup_" + uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    settings = Settings(DATABASE_URL=url, DEMO_SEED_PASSWORD="explicit-test-password")
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    try:
        async with LifespanManager(main.create_app()):
            async with engine.connect() as connection:
                assert await connection.scalar(select(func.count()).select_from(User)) == 5
        async with LifespanManager(main.create_app()):
            async with engine.connect() as connection:
                assert await connection.scalar(select(func.count()).select_from(User)) == 5
    finally:
        await engine.dispose()
        async with admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()
