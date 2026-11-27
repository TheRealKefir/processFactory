"""Idempotent demo identities. Password must be supplied explicitly via environment."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.security import hash_password
from app.models.tables import SeedHistory, Team, User


async def seed_initial_data(session: AsyncSession, settings: Settings) -> None:
    if settings.AUTH_MODE != "demo" or not settings.DEMO_SEED_PASSWORD:
        return
    if await session.get(SeedHistory, "demo-identities"):
        return
    hashed = await hash_password(settings.DEMO_SEED_PASSWORD)
    for code, roles in [
        ("team1", ["leader", "analyst", "developer", "checker"]),
        ("team2", ["leader"]),
    ]:
        team = await session.scalar(select(Team).where(Team.code == code))
        if team is None:
            team = Team(code=code, title="Команда " + code[-1])
            session.add(team)
            await session.flush()
            # Never add identities to an existing user-created team or overwrite credentials.
            for role in roles:
                login = f"{code}_{role}"
                if await session.scalar(select(User.id).where(User.login == login)) is None:
                    session.add(User(team_id=team.id, login=login, role=role, password_hash=hashed))
    session.add(SeedHistory(seed_key="demo-identities", seed_version=1))
    await session.flush()
