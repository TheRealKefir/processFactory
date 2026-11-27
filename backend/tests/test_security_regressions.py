"""Security boundary regressions independent of the PostgreSQL fixture."""

from httpx import ASGITransport, AsyncClient

from app.core.config import Settings, get_settings
from app.core.rate_limit import rate_limiter
from app.main import create_app


async def test_auth_limiter_rejects_forwarded_header_bypass() -> None:
    await rate_limiter.reset()
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(RATE_LIMIT_ENABLED=True)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for index in range(10):
            response = await client.post(
                "/api/auth/login", json={}, headers={"X-Forwarded-For": f"192.0.2.{index}"}
            )
            assert response.status_code == 422
        response = await client.post(
            "/api/auth/login", json={}, headers={"X-Forwarded-For": "192.0.2.99"}
        )
        assert response.status_code == 429
        assert int(response.headers["Retry-After"]) > 0
    await rate_limiter.reset()


async def test_team_title_must_not_persist_contact_data() -> None:
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/api/teams",
            json={
                "team_code": "testteam",
                "team_title": "member@example.test",
                "leader_login": "leader_test",
                "password": "testpass123",
            },
        )
        assert response.status_code == 422
        assert "member@example.test" not in response.text


def test_production_rejects_demo_jwt_key_and_public_team_override() -> None:
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Settings(
            AUTH_MODE="production",
            JWT_SECRET_KEY="demo-insecure-jwt-secret-key-change-in-production-min-32-chars",
        )
    settings = Settings(
        AUTH_MODE="production",
        JWT_SECRET_KEY="a-secure-production-key-with-enough-entropy-12345",
        ALLOW_PUBLIC_TEAM_CREATION=True,
    )
    assert settings.is_public_team_creation_allowed is False


def test_jwt_requires_unique_token_identifier() -> None:
    from datetime import UTC, datetime, timedelta
    from uuid import uuid4

    import jwt
    import pytest

    from app.core.errors import AppError
    from app.core.security import decode_access_token

    settings = Settings()
    now = datetime.now(UTC)
    token = jwt.encode(
        {
            "sub": str(uuid4()),
            "team_id": str(uuid4()),
            "role": "leader",
            "type": "access",
            "iat": now,
            "exp": now + timedelta(minutes=1),
        },
        settings.JWT_SECRET_KEY,
        algorithm="HS256",
    )
    with pytest.raises(AppError):
        decode_access_token(token, settings)


async def test_health_liveness_and_readiness_do_not_leak_database_errors() -> None:
    from sqlalchemy.exc import OperationalError

    from app.core.db import get_db

    app = create_app()

    class FailedDatabase:
        async def execute(self, statement):
            raise OperationalError(
                "private SQL", {"password": "private-secret"}, Exception("private DSN")
            )

    async def unavailable_db():
        yield FailedDatabase()

    app.dependency_overrides[get_db] = unavailable_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/api/health/live")).json() == {"status": "ok"}
        for path in ["/api/health", "/api/health/ready"]:
            response = await client.get(path)
            assert response.status_code == 503
            assert response.json()["code"] == "SERVICE_UNAVAILABLE"
            assert "private" not in response.text
        response = await client.get("/api/projects")
        assert response.status_code == 401
        assert response.json()["code"] == "AUTH_REQUIRED"


def test_nested_log_payload_redacts_contact_data_and_credentials() -> None:
    from app.core.logging import sanitize_pii_processor

    event = sanitize_pii_processor(
        None,
        "info",
        {
            "nested": {
                "email": "member@example.test",
                "password": "private-secret",
                "token": "opaque-value",
            },
            "event": "workflow",
        },
    )
    assert event == {
        "nested": {"email": "[REDACTED]", "password": "[REDACTED]", "token": "[REDACTED]"},
        "event": "workflow",
    }


def test_sheet_scalars_fit_postgresql_columns() -> None:
    import pytest
    from pydantic import ValidationError

    from app.schemas.projects import ProcessSheet
    from app.seed.defaults import empty_sheet

    for key, value in [
        ("durationMin", 2**31),
        ("taktSec", 2**31),
        ("targetOutput", 2**31),
        ("vppLimitMin", 1_000_000_000),
        ("vppLimitMin", 0.001),
    ]:
        sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
        sheet["shiftConfig"][key] = value
        with pytest.raises(ValidationError):
            ProcessSheet.model_validate(sheet)
