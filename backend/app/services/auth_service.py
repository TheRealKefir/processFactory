"""Transactional team bootstrap, invites and rotating refresh sessions."""

import hmac
from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import rate_limiter
from app.core.security import (
    CurrentUser,
    RoleType,
    create_access_token,
    equalize_login_timing,
    generate_invite_code,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.tables import Invite, RefreshToken, Team, User
from app.repositories.resources import authorize, not_found, page
from app.schemas.auth import (
    AuthSessionResponse,
    InviteCreateRequest,
    InviteCreateResponse,
    InviteSummaryResponse,
    JoinByInviteRequest,
    LoginRequest,
    TeamBootstrapRequest,
    UserProfileResponse,
)


def token_invalid() -> AppError:
    return AppError(401, "AUTH_TOKEN_INVALID", "Недействительный токен сессии.")


async def profile(db: AsyncSession, user_id: UUID) -> UserProfileResponse:
    pair = (
        await db.execute(
            select(User, Team)
            .join(Team, User.team_id == Team.id)
            .where(User.id == user_id, User.is_active.is_(True))
        )
    ).one_or_none()
    if pair is None:
        raise token_invalid()
    user, team = pair
    return UserProfileResponse(
        id=user.id,
        login=user.login,
        team_id=team.id,
        team_code=team.code,
        team_title=team.title,
        role=cast(RoleType, user.role),
    )


async def issue_session(
    db: AsyncSession, user: User, settings: Settings, family_id: UUID | None = None
) -> tuple[AuthSessionResponse, str, RefreshToken]:
    raw = generate_refresh_token()
    refresh = RefreshToken(
        user_id=user.id,
        family_id=family_id or uuid4(),
        token_hash=hash_token(raw),
        expires_at=datetime.now(UTC) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    )
    db.add(refresh)
    await db.flush()
    access, ttl = create_access_token(user.id, user.team_id, cast(RoleType, user.role), settings)
    return (
        AuthSessionResponse(access_token=access, expires_in=ttl, user=await profile(db, user.id)),
        raw,
        refresh,
    )


async def bootstrap(
    db: AsyncSession, data: TeamBootstrapRequest, settings: Settings, bootstrap_token: str | None
) -> tuple[AuthSessionResponse, str]:
    if not settings.is_public_team_creation_allowed:
        if not settings.BOOTSTRAP_TOKEN or not hmac.compare_digest(
            bootstrap_token or "", settings.BOOTSTRAP_TOKEN
        ):
            raise AppError(403, "REGISTRATION_DISABLED", "Создание команды отключено.")
    hashed = await hash_password(data.password)
    if settings.AUTH_MODE == "production":
        # Serialize production bootstrap; the first team consumes the bootstrap capability.
        from sqlalchemy import text

        await db.execute(
            text("SELECT pg_advisory_xact_lock(:key)"), {"key": settings.ADVISORY_LOCK_KEY + 1}
        )
        if await db.scalar(select(Team.id).limit(1)) is not None:
            raise AppError(403, "REGISTRATION_DISABLED", "Первоначальная команда уже создана.")
    team = Team(code=data.team_code, title=data.team_title)
    db.add(team)
    await db.flush()
    user = User(team_id=team.id, login=data.leader_login, password_hash=hashed, role="leader")
    db.add(user)
    await db.flush()
    response, raw, _ = await issue_session(db, user, settings)
    await db.commit()
    return response, raw


async def join(
    db: AsyncSession, data: JoinByInviteRequest, settings: Settings
) -> tuple[AuthSessionResponse, str]:
    hashed = await hash_password(data.password)
    invite = await db.scalar(
        select(Invite).where(Invite.code_hash == hash_token(data.invite_code)).with_for_update()
    )
    now = datetime.now(UTC)
    if (
        invite is None
        or invite.revoked_at is not None
        or invite.expires_at <= now
        or invite.used_count >= invite.max_uses
    ):
        raise AppError(400, "AUTH_INVITE_INVALID", "Приглашение недействительно.")
    invite.used_count += 1
    user = User(team_id=invite.team_id, login=data.login, password_hash=hashed, role=invite.role)
    db.add(user)
    await db.flush()
    response, raw, _ = await issue_session(db, user, settings)
    await db.commit()
    return response, raw


async def login(
    db: AsyncSession, data: LoginRequest, settings: Settings
) -> tuple[AuthSessionResponse, str]:
    key = settings.effective_rate_limit_key
    if settings.RATE_LIMIT_ENABLED:
        await rate_limiter.ensure_login_not_locked(login=data.login, secret=key)
    user = await db.scalar(select(User).where(User.login == data.login, User.is_active.is_(True)))
    if user is None:
        await equalize_login_timing(data.password)
        valid, rehash = False, False
    else:
        valid, rehash = await verify_password(data.password, user.password_hash)
    if not valid or user is None:
        if settings.RATE_LIMIT_ENABLED:
            await rate_limiter.record_login_failure(login=data.login, secret=key)
        raise AppError(401, "AUTH_INVALID_CREDENTIALS", "Неверный логин или пароль.")
    if rehash:
        user.password_hash = await hash_password(data.password)
    await rate_limiter.clear_login_failures(login=data.login, secret=key)
    response, raw, _ = await issue_session(db, user, settings)
    await db.commit()
    return response, raw


async def refresh(
    db: AsyncSession, raw: str | None, settings: Settings
) -> tuple[AuthSessionResponse, str]:
    if not raw:
        raise token_invalid()
    # User lock serializes every token in a family with logout and reuse detection.
    # Locking only the token permits rotation of a descendant during family revocation.
    candidate = await db.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))
    )
    if candidate is None:
        raise token_invalid()
    user = await db.scalar(select(User).where(User.id == candidate.user_id).with_for_update())
    await db.refresh(candidate)
    now = datetime.now(UTC)
    if candidate.revoked_at is not None:
        await db.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == candidate.family_id)
            .values(revoked_at=now)
        )
        await db.commit()  # Security revocation must survive the 401 response.
        raise AppError(
            401, "AUTH_REFRESH_REUSED", "Сессия отозвана после повторного использования токена."
        )
    if candidate.expires_at <= now:
        raise AppError(401, "AUTH_TOKEN_EXPIRED", "Срок действия сессии истёк.")
    if user is None or not user.is_active:
        raise token_invalid()
    response, new_raw, replacement = await issue_session(db, user, settings, candidate.family_id)
    candidate.revoked_at = now
    candidate.replaced_by_id = replacement.id
    await db.commit()
    return response, new_raw


async def logout(db: AsyncSession, raw: str | None) -> None:
    if raw:
        token = await db.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))
        )
        if token:
            await db.scalar(select(User).where(User.id == token.user_id).with_for_update())
            await db.execute(
                update(RefreshToken)
                .where(RefreshToken.family_id == token.family_id)
                .values(revoked_at=datetime.now(UTC))
            )
            await db.commit()


def check_team(team_id: UUID, user: CurrentUser) -> None:
    if team_id != user.team_id:
        raise not_found()
    authorize(user, "invites:manage")


def invite_summary(row: Invite) -> InviteSummaryResponse:
    return InviteSummaryResponse(
        **{key: getattr(row, key) for key in InviteSummaryResponse.model_fields}
    )


async def create_invite(
    db: AsyncSession, team_id: UUID, user: CurrentUser, data: InviteCreateRequest
) -> InviteCreateResponse:
    check_team(team_id, user)
    raw = generate_invite_code()
    invite = Invite(
        team_id=team_id,
        code_hash=hash_token(raw),
        role=data.role,
        max_uses=data.max_uses,
        expires_at=datetime.now(UTC) + timedelta(hours=data.expires_in_hours),
        created_by_user_id=user.user_id,
    )
    db.add(invite)
    await db.flush()
    response = InviteCreateResponse(**invite_summary(invite).model_dump(), invite_code=raw)
    await db.commit()
    return response


async def list_invites(
    db: AsyncSession, team_id: UUID, user: CurrentUser, **kwargs: object
) -> tuple[list[InviteSummaryResponse], int]:
    check_team(team_id, user)
    rows, total = await page(db, Invite, [Invite.team_id == team_id], **kwargs)  # type: ignore[arg-type]
    return [invite_summary(row) for row in rows], total


async def revoke_invite(
    db: AsyncSession, team_id: UUID, invite_id: UUID, user: CurrentUser
) -> None:
    check_team(team_id, user)
    row = await db.scalar(
        select(Invite).where(Invite.id == invite_id, Invite.team_id == team_id).with_for_update()
    )
    if row is None:
        raise not_found()
    row.revoked_at = datetime.now(UTC)
    await db.commit()
