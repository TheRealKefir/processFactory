from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel

from app.schemas.common import Key, WriteModel


class AcceptanceCheckRequest(WriteModel):
    run_id: UUID
    sheet_key: Key


class AcceptanceCheckResponse(BaseModel):
    id: UUID
    project_id: UUID
    run_id: UUID
    sheet_key: str
    document_version: int
    passed: bool
    criteria: dict[str, Any]
    checked_by_user_id: UUID | None
    created_at: datetime
