"""HTTP runtime contracts exercised without PostgreSQL or a running server."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


async def test_project_sync_preflight_allows_idempotency_header() -> None:
    async with AsyncClient(
        transport=ASGITransport(app=create_app()), base_url="http://test"
    ) as client:
        response = await client.options(
            "/api/projects/project-id",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": (
                    "Authorization,Content-Type,X-Requested-With,Idempotency-Key"
                ),
            },
        )

    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert response.headers["Access-Control-Allow-Credentials"] == "true"
    allowed_headers = response.headers["Access-Control-Allow-Headers"].lower().split(", ")
    assert "idempotency-key" in allowed_headers


@pytest.mark.parametrize(
    ("origin", "method", "headers"),
    [
        ("https://untrusted.example", "PUT", "Idempotency-Key"),
        ("http://localhost:5173", "PATCH", "Idempotency-Key"),
        ("http://localhost:5173", "PUT", "X-Unapproved-Header"),
    ],
)
async def test_preflight_rejects_unapproved_origin_method_or_header(
    origin: str, method: str, headers: str
) -> None:
    async with AsyncClient(
        transport=ASGITransport(app=create_app()), base_url="http://test"
    ) as client:
        response = await client.options(
            "/api/projects/project-id",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": headers,
            },
        )

    assert response.status_code == 400
    assert response.headers.get("Access-Control-Allow-Origin") != "*"
    if origin == "https://untrusted.example":
        assert "Access-Control-Allow-Origin" not in response.headers


async def test_swagger_docs_load_schema_through_api_prefix() -> None:
    async with AsyncClient(
        transport=ASGITransport(app=create_app()), base_url="http://test"
    ) as client:
        response = await client.get("/api/docs")

    assert response.status_code == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert "'/api/openapi.json'" in response.text


async def test_openapi_schema_is_available_beneath_api_prefix() -> None:
    async with AsyncClient(
        transport=ASGITransport(app=create_app()), base_url="http://test"
    ) as client:
        response = await client.get("/api/openapi.json")

    assert response.status_code == 200
    schema = response.json()
    assert "/api/projects" in schema["paths"]
    assert "/api/health/live" in schema["paths"]
