"""Strict boundary DTOs, payload limits and JSON privacy guard."""

import json
import re
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.logging import FORBIDDEN_LOG_KEYS

Key = Annotated[str, Field(min_length=1, max_length=64)]

_EMAIL = re.compile(r"[\w.+%-]+@[\w.-]+\.[A-Za-z]{2,}")
_PHONE = re.compile(r"(?<!\w)(?:\+7|8)[ ()-]*\d{3}[ ()-]*\d{3}[ ()-]*\d{2}[ ()-]*\d{2}(?!\w)")


def guard_json(value: Any) -> None:
    """Bound input size and reject explicit PII/secret fields throughout documents."""
    raw = json.dumps(value, ensure_ascii=False, default=str, allow_nan=False)
    if len(raw.encode()) > 2_000_000:
        raise ValueError("Документ превышает допустимый размер 2 МБ.")

    def walk(item: Any, depth: int = 0) -> None:
        if depth > 40:
            raise ValueError("Превышена допустимая вложенность документа.")
        if isinstance(item, dict):
            for key, child in item.items():
                if str(key).lower() in FORBIDDEN_LOG_KEYS:
                    raise ValueError("Персональные данные и секреты в документе запрещены.")
                walk(child, depth + 1)
        elif isinstance(item, list):
            for child in item:
                walk(child, depth + 1)
        elif isinstance(item, str) and (_EMAIL.search(item) or _PHONE.search(item)):
            raise ValueError("Персональные данные в документе запрещены.")

    walk(value)


class WriteModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class DocumentModel(WriteModel):
    @model_validator(mode="before")
    @classmethod
    def privacy_and_size(cls, value: Any) -> Any:
        guard_json(value)
        return value


class Page[T](BaseModel):
    items: list[T]
    total: int
    limit: int
    offset: int


class TemplatesResponse(BaseModel):
    items: list[dict[str, Any]]


class HealthResponse(BaseModel):
    status: str = "ok"
    db: str | None = None
