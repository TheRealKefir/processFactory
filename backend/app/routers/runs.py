from typing import Literal
from uuid import UUID

from fastapi import APIRouter

from app.models.tables import ShiftRun
from app.repositories.resources import get_child, get_team_project
from app.routers.dependencies import Db, Limit, Offset, Order, User
from app.schemas.common import Page
from app.schemas.runs import ShiftRunCreateRequest, ShiftRunResponse, ShiftRunSummaryResponse
from app.services import run_service

router = APIRouter(prefix="/api/projects/{project_id}/runs", tags=["runs"])


@router.post("", response_model=ShiftRunResponse, status_code=201)
async def create(
    project_id: UUID, data: ShiftRunCreateRequest, db: Db, user: User
) -> ShiftRunResponse:
    return await run_service.create(db, user, project_id, data)


@router.get("", response_model=Page[ShiftRunSummaryResponse])
async def list_runs(
    project_id: UUID,
    db: Db,
    user: User,
    sheet_key: str | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
    sort_by: Literal["created_at", "valid_output", "vpp_min"] = "created_at",
    sort_order: Order = "desc",
) -> Page[ShiftRunSummaryResponse]:
    items, total = await run_service.list_runs(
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


@router.get("/{run_id}", response_model=ShiftRunResponse)
async def get_run(project_id: UUID, run_id: UUID, db: Db, user: User) -> ShiftRunResponse:
    await get_team_project(db, project_id, user)
    return run_service.run_response(await get_child(db, ShiftRun, project_id, run_id))
