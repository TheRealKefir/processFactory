from typing import Literal
from uuid import UUID

from fastapi import APIRouter

from app.routers.dependencies import Db, Limit, Offset, Order, User
from app.schemas.acceptance import AcceptanceCheckRequest, AcceptanceCheckResponse
from app.schemas.common import Page
from app.services import acceptance_service

router = APIRouter(prefix="/api/projects/{project_id}", tags=["acceptance"])


@router.post("/acceptance-check", response_model=AcceptanceCheckResponse, status_code=201)
async def create(
    project_id: UUID, data: AcceptanceCheckRequest, db: Db, user: User
) -> AcceptanceCheckResponse:
    return await acceptance_service.create(db, user, project_id, data)


@router.get("/acceptance-checks", response_model=Page[AcceptanceCheckResponse])
async def list_checks(
    project_id: UUID,
    db: Db,
    user: User,
    sheet_key: str | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
    sort_by: Literal["created_at"] = "created_at",
    sort_order: Order = "desc",
) -> Page[AcceptanceCheckResponse]:
    items, total = await acceptance_service.list_checks(
        db,
        user,
        project_id,
        sheet_key,
        limit=limit,
        offset=offset,
        sort_by=sort_by,
        sort_order=sort_order,
    )
    return Page(items=items, total=total, limit=limit, offset=offset)
