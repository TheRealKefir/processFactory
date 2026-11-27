from fastapi import APIRouter
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.errors import AppError
from app.routers.dependencies import Db
from app.schemas.common import HealthResponse

router = APIRouter(prefix="/api/health", tags=["health"])


@router.get("/live", response_model=HealthResponse, response_model_exclude_none=True)
async def live() -> HealthResponse:
    return HealthResponse()


@router.get("/ready", response_model=HealthResponse)
@router.get("", response_model=HealthResponse)
async def ready(db: Db) -> HealthResponse:
    try:
        await db.execute(text("SELECT 1"))
    except (SQLAlchemyError, OSError) as exc:
        raise AppError(503, "SERVICE_UNAVAILABLE", "База данных временно недоступна.") from exc
    return HealthResponse(db="connected")
