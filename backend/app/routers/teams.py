from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response

from app.core.rate_limit import make_rate_limit_dependency
from app.routers.auth import Config, set_refresh_cookie
from app.routers.dependencies import Db, Limit, Offset, Order, User
from app.schemas.auth import (
    AuthSessionResponse,
    InviteCreateRequest,
    InviteCreateResponse,
    InviteSummaryResponse,
    TeamBootstrapRequest,
)
from app.schemas.common import Page
from app.services import auth_service

router = APIRouter(prefix="/api/teams", tags=["teams"])


@router.post(
    "",
    response_model=AuthSessionResponse,
    status_code=201,
    dependencies=[Depends(make_rate_limit_dependency("bootstrap"))],
)
async def bootstrap(
    data: TeamBootstrapRequest,
    response: Response,
    db: Db,
    settings: Config,
    x_bootstrap_token: Annotated[str | None, Header(alias="X-Bootstrap-Token")] = None,
) -> AuthSessionResponse:
    session, raw = await auth_service.bootstrap(db, data, settings, x_bootstrap_token)
    set_refresh_cookie(response, raw, settings)
    return session


@router.post("/{team_id}/invites", response_model=InviteCreateResponse, status_code=201)
async def create_invite(
    team_id: UUID, data: InviteCreateRequest, db: Db, user: User
) -> InviteCreateResponse:
    return await auth_service.create_invite(db, team_id, user, data)


@router.get("/{team_id}/invites", response_model=Page[InviteSummaryResponse])
async def list_invites(
    team_id: UUID,
    db: Db,
    user: User,
    limit: Limit = 20,
    offset: Offset = 0,
    sort_by: Literal["created_at", "expires_at"] = "created_at",
    sort_order: Order = "desc",
) -> Page[InviteSummaryResponse]:
    items, total = await auth_service.list_invites(
        db, team_id, user, limit=limit, offset=offset, sort_by=sort_by, sort_order=sort_order
    )
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.delete("/{team_id}/invites/{invite_id}", status_code=204, response_class=Response)
async def revoke_invite(team_id: UUID, invite_id: UUID, db: Db, user: User) -> Response:
    await auth_service.revoke_invite(db, team_id, invite_id, user)
    return Response(status_code=204)
