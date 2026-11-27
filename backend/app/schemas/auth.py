from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.security import RoleType
from app.schemas.common import WriteModel, guard_json

Login = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_.-]{3,64}$")]
Password = Annotated[str, Field(min_length=8, max_length=128)]


class TeamBootstrapRequest(WriteModel):
    team_code: str = Field(pattern=r"^[a-zA-Z0-9_-]{3,64}$")
    team_title: str = Field(min_length=1, max_length=200)

    @field_validator("team_title")
    @classmethod
    def title_without_contacts(cls, value: str) -> str:
        guard_json(value)
        return value

    leader_login: Login
    password: Password


class JoinByInviteRequest(WriteModel):
    invite_code: str = Field(min_length=8, max_length=256)
    login: Login
    password: Password


class LoginRequest(WriteModel):
    login: Login
    password: str = Field(min_length=1, max_length=128)


class UserProfileResponse(BaseModel):
    id: UUID
    login: str
    team_id: UUID
    team_code: str
    team_title: str
    role: RoleType


class AuthSessionResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    user: UserProfileResponse


class InviteCreateRequest(WriteModel):
    role: RoleType
    expires_in_hours: int = Field(default=24, ge=1, le=720)
    max_uses: int = Field(default=1, ge=1, le=50)


class InviteSummaryResponse(BaseModel):
    id: UUID
    team_id: UUID
    role: RoleType
    max_uses: int
    used_count: int
    expires_at: datetime
    revoked_at: datetime | None
    created_at: datetime


class InviteCreateResponse(InviteSummaryResponse):
    invite_code: str
