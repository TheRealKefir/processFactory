"""FastAPI application, migrations and seed in one advisory-locked transaction."""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

import structlog
from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import JSONResponse, Response

from app.core.config import get_settings
from app.core.db import engine
from app.core.errors import ErrorResponse, register_exception_handlers
from app.core.logging import configure_logging
from app.routers import acceptance, auth, health, losses, projects, runs, teams, templates
from app.seed.default_data import seed_initial_data

ALEMBIC_PATH = Path(__file__).resolve().parents[1] / "alembic.ini"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(settings.LOG_LEVEL)
    if settings.RUN_MIGRATIONS_ON_STARTUP:
        cfg = Config(str(ALEMBIC_PATH))
        async with engine.begin() as connection:
            await connection.execute(
                text("SELECT pg_advisory_xact_lock(:key)"), {"key": settings.ADVISORY_LOCK_KEY}
            )

            def upgrade(sync_connection: object) -> None:
                cfg.attributes["connection"] = sync_connection
                command.upgrade(cfg, "head")

            await connection.run_sync(upgrade)
            async with AsyncSession(bind=connection, expire_on_commit=False) as session:
                await seed_initial_data(session, settings)
    try:
        yield
    finally:
        await engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        lifespan=lifespan,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )
    register_exception_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Requested-With",
            "X-Bootstrap-Token",
            "Idempotency-Key",
        ],
    )

    @app.exception_handler(IntegrityError)
    async def integrity_error(request: Request, exc: IntegrityError) -> JSONResponse:
        # Never log SQL parameters, passwords, tokens, invite codes or submitted content.
        body = ErrorResponse(
            detail="Ресурс с такими данными уже существует либо данные связаны с другим ресурсом.",
            code="RESOURCE_ALREADY_EXISTS",
        )
        return JSONResponse(status_code=409, content=body.model_dump(mode="json"))

    @app.middleware("http")
    async def safe_request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = str(uuid4())
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id)
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        return response

    for router in (
        health.router,
        auth.router,
        teams.router,
        templates.router,
        projects.router,
        runs.router,
        losses.router,
        acceptance.router,
    ):
        app.include_router(router)
    return app


app = create_app()
