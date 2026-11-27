from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Response

from app.repositories.resources import get_team_project
from app.routers.dependencies import Db, Limit, Offset, Order, User
from app.schemas.common import Page
from app.schemas.projects import (
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectListItemResponse,
    ProjectUpdateRequest,
)
from app.services import project_service

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.post(
    "", response_model=ProjectDetailResponse, response_model_exclude_unset=True, status_code=201
)
async def create(data: ProjectCreateRequest, db: Db, user: User) -> ProjectDetailResponse:
    return await project_service.create(db, user, data)


@router.get("", response_model=Page[ProjectListItemResponse])
async def list_projects(
    db: Db,
    user: User,
    limit: Limit = 20,
    offset: Offset = 0,
    sort_by: Literal["updated_at", "created_at", "name"] = "updated_at",
    sort_order: Order = "desc",
) -> Page[ProjectListItemResponse]:
    items, total = await project_service.list_projects(
        db, user, limit=limit, offset=offset, sort_by=sort_by, sort_order=sort_order
    )
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.get(
    "/{project_id}", response_model=ProjectDetailResponse, response_model_exclude_unset=True
)
async def get_project(project_id: UUID, db: Db, user: User) -> ProjectDetailResponse:
    return await project_service.detail(db, await get_team_project(db, project_id, user))


@router.put(
    "/{project_id}", response_model=ProjectDetailResponse, response_model_exclude_unset=True
)
async def update(
    project_id: UUID, data: ProjectUpdateRequest, db: Db, user: User
) -> ProjectDetailResponse:
    return await project_service.update_project(db, user, project_id, data)


@router.delete("/{project_id}", status_code=204, response_class=Response)
async def remove(project_id: UUID, db: Db, user: User) -> Response:
    await project_service.remove(db, user, project_id)
    return Response(status_code=204)
