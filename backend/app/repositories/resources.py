"""Centralized scoped data access, pagination and atomic optimistic concurrency."""

from datetime import UTC, datetime
from typing import Any, TypeVar
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import Base
from app.core.errors import AppError
from app.core.security import CurrentUser, has_permission
from app.models.tables import LossCase, Project, ProjectSheet

T = TypeVar("T", bound=Base)


def not_found() -> AppError:
    return AppError(404, "RESOURCE_NOT_FOUND", "Ресурс не найден.")


def authorize(user: CurrentUser, permission: str) -> None:
    if not has_permission(user.role, permission):
        raise AppError(403, "FORBIDDEN_ROLE", "Недостаточно прав роли для выполнения действия.")


async def get_team_project(
    db: AsyncSession,
    project_id: UUID,
    user: CurrentUser,
    permission: str = "projects:read",
    lock: bool = False,
) -> Project:
    stmt = select(Project).where(Project.id == project_id, Project.team_id == user.team_id)
    if lock:
        stmt = stmt.with_for_update()
    project = await db.scalar(stmt)
    if project is None:
        raise not_found()
    authorize(user, permission)
    return project


async def get_sheet(db: AsyncSession, project_id: UUID, key: str) -> ProjectSheet:
    sheet = await db.scalar(
        select(ProjectSheet).where(
            ProjectSheet.project_id == project_id, ProjectSheet.sheet_key == key
        )
    )
    if sheet is None:
        raise not_found()
    return sheet


async def get_child[T: Base](
    db: AsyncSession, model: type[T], project_id: UUID, child_id: UUID
) -> T:
    row = await db.scalar(select(model).where(model.id == child_id, model.project_id == project_id))  # type: ignore[attr-defined]
    if row is None:
        raise not_found()
    return row


async def page[T: Base](
    db: AsyncSession,
    model: type[T],
    filters: list[Any],
    *,
    limit: int,
    offset: int,
    sort_by: str,
    sort_order: str,
) -> tuple[list[T], int]:
    total = await db.scalar(select(func.count()).select_from(model).where(*filters))
    column = getattr(model, sort_by)
    order = column.asc() if sort_order == "asc" else column.desc()
    rows = await db.scalars(
        select(model)
        .where(*filters)
        .order_by(order, model.id)  # type: ignore[attr-defined]
        .limit(limit)
        .offset(offset)
    )
    return list(rows), total or 0


def version_conflict_error(row: Project | LossCase) -> AppError:
    """Use identical conflict details for locked preflight and the atomic update guard."""
    return AppError(
        409,
        "VERSION_CONFLICT",
        "Документ изменён. Разрешите конфликт версий.",
        meta={"server_version": row.version, "server_updated_at": row.updated_at.isoformat()},
    )


async def update_versioned(
    db: AsyncSession, row: Project | LossCase, team_id: UUID, expected: int, values: dict[str, Any]
) -> None:
    model = type(row)
    filters = [model.id == row.id, model.version == expected]
    if isinstance(row, Project):
        filters.append(Project.team_id == team_id)
    else:
        filters.append(
            LossCase.project_id.in_(select(Project.id).where(Project.team_id == team_id))
        )
    found = await db.scalar(
        update(model)
        .where(*filters)
        .values(**values, version=model.version + 1, updated_at=datetime.now(UTC))
        .returning(model.id)
        .execution_options(synchronize_session=False)
    )
    if found is None:
        await db.refresh(row)
        raise version_conflict_error(row)
    await db.refresh(row)


async def delete_sheets(db: AsyncSession, project_id: UUID) -> None:
    await db.execute(delete(ProjectSheet).where(ProjectSheet.project_id == project_id))
