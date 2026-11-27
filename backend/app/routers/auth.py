from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.core.config import Settings, get_settings
from app.core.rate_limit import make_rate_limit_dependency
from app.core.security import verify_csrf_header
from app.routers.dependencies import Db, User
from app.schemas.auth import (
    AuthSessionResponse,
    JoinByInviteRequest,
    LoginRequest,
    UserProfileResponse,
)
from app.services import auth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])
Config = Annotated[Settings, Depends(get_settings)]


def set_refresh_cookie(response: Response, raw: str, settings: Settings) -> None:
    response.set_cookie(
        settings.REFRESH_COOKIE_NAME,
        raw,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="lax",
        path="/api/auth",
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
    )


@router.post(
    "/join",
    response_model=AuthSessionResponse,
    status_code=201,
    dependencies=[Depends(make_rate_limit_dependency("join"))],
)
async def join(
    data: JoinByInviteRequest, response: Response, db: Db, settings: Config
) -> AuthSessionResponse:
    session, raw = await auth_service.join(db, data, settings)
    set_refresh_cookie(response, raw, settings)
    return session


@router.post(
    "/login",
    response_model=AuthSessionResponse,
    dependencies=[Depends(make_rate_limit_dependency("login"))],
)
async def login(
    data: LoginRequest, response: Response, db: Db, settings: Config
) -> AuthSessionResponse:
    session, raw = await auth_service.login(db, data, settings)
    set_refresh_cookie(response, raw, settings)
    return session


@router.post(
    "/refresh",
    response_model=AuthSessionResponse,
    dependencies=[Depends(verify_csrf_header), Depends(make_rate_limit_dependency("refresh"))],
)
async def refresh(
    request: Request, response: Response, db: Db, settings: Config
) -> AuthSessionResponse:
    session, raw = await auth_service.refresh(
        db, request.cookies.get(settings.REFRESH_COOKIE_NAME), settings
    )
    set_refresh_cookie(response, raw, settings)
    return session


@router.post("/logout", status_code=204, response_class=Response)
async def logout(request: Request, db: Db, settings: Config) -> Response:
    raw = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if raw:
        verify_csrf_header(request.headers.get("X-Requested-With"))
    await auth_service.logout(db, raw)
    response = Response(status_code=204)
    response.delete_cookie(
        settings.REFRESH_COOKIE_NAME,
        path="/api/auth",
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="lax",
    )
    return response


@router.get("/me", response_model=UserProfileResponse)
async def me(db: Db, user: User) -> UserProfileResponse:
    return await auth_service.profile(db, user.user_id)
