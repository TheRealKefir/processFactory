from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Response

from app.routers.dependencies import Db, Limit, Offset, Order, User
from app.schemas.common import Page
from app.schemas.losses import LossCaseCreateRequest, LossCaseResponse, LossCaseUpdateRequest
from app.services import loss_service

router = APIRouter(prefix="/api/projects/{project_id}/losses", tags=["losses"])


@router.post("", response_model=LossCaseResponse, status_code=201)
async def create(
    project_id: UUID, data: LossCaseCreateRequest, db: Db, user: User
) -> LossCaseResponse:
    return await loss_service.create(db, user, project_id, data)


@router.get("", response_model=Page[LossCaseResponse])
async def list_losses(
    project_id: UUID,
    db: Db,
    user: User,
    sheet_key: str | None = None,
    status: Literal["draft", "applied"] | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
    sort_by: Literal["updated_at", "created_at"] = "updated_at",
    sort_order: Order = "desc",
) -> Page[LossCaseResponse]:
    items, total = await loss_service.list_losses(
        db,
        user,
        project_id,
        sheet_key,
        status,
        limit=limit,
        offset=offset,
        sort_by=sort_by,
        sort_order=sort_order,
    )
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.put("/{loss_id}", response_model=LossCaseResponse)
async def update(
    project_id: UUID, loss_id: UUID, data: LossCaseUpdateRequest, db: Db, user: User
) -> LossCaseResponse:
    return await loss_service.update_loss(db, user, project_id, loss_id, data)


@router.delete("/{loss_id}", status_code=204, response_class=Response)
async def remove(project_id: UUID, loss_id: UUID, db: Db, user: User) -> Response:
    await loss_service.remove(db, user, project_id, loss_id)
    return Response(status_code=204)
