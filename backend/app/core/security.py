"""Argon2id password hashing, JWT HS256 tokens, and RBAC permission helpers."""

import asyncio
import hashlib
import secrets
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.errors import AppError

RoleType = Literal["leader", "analyst", "developer", "checker"]
VALID_ROLES: frozenset[str] = frozenset({"leader", "analyst", "developer", "checker"})

# Declarative RBAC matrix (ADR-0003 §2.5)
ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "auth:me": frozenset({"leader", "analyst", "developer", "checker"}),
    "templates:read": frozenset({"leader", "analyst", "developer", "checker"}),
    "invites:manage": frozenset({"leader"}),
    "projects:read": frozenset({"leader", "analyst", "developer", "checker"}),
    "projects:write": frozenset({"leader", "analyst", "developer"}),
    "projects:delete": frozenset({"leader"}),
    "runs:read": frozenset({"leader", "analyst", "developer", "checker"}),
    "runs:write": frozenset({"leader", "analyst", "developer"}),
    "losses:read": frozenset({"leader", "analyst", "developer", "checker"}),
    "losses:write": frozenset({"leader", "analyst", "developer"}),
    "acceptance:read": frozenset({"leader", "analyst", "developer", "checker"}),
    "acceptance:check": frozenset({"leader", "analyst", "checker"}),
}

_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)

# Precomputed dummy Argon2id hash to mitigate user-enumeration timing differences
_DUMMY_HASH = _password_hasher.hash("dummy-timing-equalization-password")

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class CurrentUser:
    """Authenticated user context extracted from validated JWT access token."""

    user_id: UUID
    team_id: UUID
    role: RoleType


async def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id off the asyncio event loop."""
    return await asyncio.to_thread(_password_hasher.hash, password)


def _verify_password_sync(password: str, password_hash: str) -> tuple[bool, bool]:
    try:
        valid = _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False, False
    if not valid:
        return False, False
    return True, _password_hasher.check_needs_rehash(password_hash)


async def verify_password(password: str, password_hash: str) -> tuple[bool, bool]:
    """Verify password against Argon2id hash off the event loop; returns (valid, needs_rehash)."""
    return await asyncio.to_thread(_verify_password_sync, password, password_hash)


async def equalize_login_timing(password: str) -> None:
    """Run dummy Argon2id check when login does not exist to prevent timing side-channels."""
    await asyncio.to_thread(_verify_password_sync, password, _DUMMY_HASH)


def hash_token(raw_token: str) -> str:
    """Compute SHA-256 hex digest for refresh tokens and invite codes."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_refresh_token() -> str:
    """Generate a cryptographically random refresh token."""
    return secrets.token_urlsafe(48)


def generate_invite_code() -> str:
    """Generate a cryptographically random one-time team invite code."""
    return secrets.token_urlsafe(24)


def create_access_token(
    user_id: UUID,
    team_id: UUID,
    role: RoleType,
    settings: Settings,
) -> tuple[str, int]:
    """Issue a short-lived HS256 JWT access token without any PII claims."""
    now = datetime.now(UTC)
    expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    exp = now + timedelta(seconds=expires_in)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "team_id": str(team_id),
        "role": role,
        "jti": str(uuid4()),
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    token = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm="HS256")
    return token, expires_in


def decode_access_token(token: str, settings: Settings) -> CurrentUser:
    """Decode and validate an HS256 JWT access token using explicit algorithms allowlist."""
    try:
        # Fresh options dict on each decode call to prevent internal PyJWT mutation issues
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=["HS256"],
            options={"require": ["sub", "team_id", "role", "jti", "exp", "iat", "type"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AppError(
            status_code=401,
            code="AUTH_TOKEN_EXPIRED",
            detail="Срок действия токена авторизации истёк.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise AppError(
            status_code=401,
            code="AUTH_TOKEN_INVALID",
            detail="Недействительный токен авторизации.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if payload.get("type") != "access":
        raise AppError(
            status_code=401,
            code="AUTH_TOKEN_INVALID",
            detail="Недопустимый тип токена авторизации.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    raw_role = str(payload.get("role", ""))
    if raw_role not in VALID_ROLES:
        raise AppError(
            status_code=401,
            code="AUTH_TOKEN_INVALID",
            detail="В токене указана недопустимая роль пользователя.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        user_id = UUID(str(payload["sub"]))
        team_id = UUID(str(payload["team_id"]))
    except (KeyError, ValueError) as exc:
        raise AppError(
            status_code=401,
            code="AUTH_TOKEN_INVALID",
            detail="Некорректный формат идентификаторов в токене.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    role: RoleType = raw_role  # type: ignore[assignment]
    return CurrentUser(user_id=user_id, team_id=team_id, role=role)


def has_permission(role: str, permission: str) -> bool:
    """Return True if the given role grants the requested permission."""
    allowed_roles = ROLE_PERMISSIONS.get(permission, frozenset())
    return role in allowed_roles


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> CurrentUser:
    """FastAPI dependency extracting and validating the authenticated user from Bearer JWT."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AppError(
            status_code=401,
            code="AUTH_REQUIRED",
            detail="Требуется авторизация (отсутствует Bearer-токен).",
            headers={"WWW-Authenticate": "Bearer"},
        )
    current = decode_access_token(credentials.credentials, settings)
    from app.models.tables import User

    user = await db.scalar(
        select(User).where(
            User.id == current.user_id,
            User.team_id == current.team_id,
            User.role == current.role,
            User.is_active.is_(True),
        )
    )
    if user is None:
        raise AppError(401, "AUTH_TOKEN_INVALID", "Сессия пользователя более недействительна.")
    return current


def require_permission(
    permission: str,
) -> Callable[[CurrentUser], Coroutine[Any, Any, CurrentUser]]:
    """Build a FastAPI dependency enforcing RBAC permission for the current user."""

    async def _dependency(
        current_user: Annotated[CurrentUser, Depends(get_current_user)],
    ) -> CurrentUser:
        if not has_permission(current_user.role, permission):
            raise AppError(
                status_code=403,
                code="FORBIDDEN_ROLE",
                detail="Недостаточно прав роли для выполнения этого действия.",
            )
        return current_user

    return _dependency


def verify_csrf_header(
    x_requested_with: Annotated[str | None, Header(alias="X-Requested-With")] = None,
) -> None:
    """Verify X-Requested-With header on cookie-authenticated auth mutations."""
    if x_requested_with != "XMLHttpRequest":
        raise AppError(
            status_code=401,
            code="AUTH_REQUIRED",
            detail="Отсутствует обязательный заголовок безопасности X-Requested-With.",
        )
