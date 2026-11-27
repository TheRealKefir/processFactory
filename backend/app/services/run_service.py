"""Append-only calculated snapshots; the server never rewrites prior runs."""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import CurrentUser
from app.models.tables import ShiftRun
from app.repositories.resources import get_sheet, get_team_project, page
from app.schemas.runs import ShiftRunCreateRequest, ShiftRunResponse, ShiftRunSummaryResponse


def run_response(row: ShiftRun) -> ShiftRunResponse:
    renamed = {
        "input_snapshot": "input_snapshot_jsonb",
        "marks": "marks_jsonb",
        "summary": "summary_jsonb",
    }
    return ShiftRunResponse.model_validate(
        {k: getattr(row, renamed.get(k, k)) for k in ShiftRunResponse.model_fields}
    )


async def create(
    db: AsyncSession, user: CurrentUser, project_id: UUID, data: ShiftRunCreateRequest
) -> ShiftRunResponse:
    project = await get_team_project(db, project_id, user, "runs:write", lock=True)
    await get_sheet(db, project_id, data.sheet_key)
    if data.project_version > project.version:
        raise AppError(400, "BAD_REQUEST", "Версия прогона превышает текущую версию проекта.")
    values = data.model_dump(exclude={"input_snapshot", "marks", "summary"})
    row = ShiftRun(
        project_id=project_id,
        created_by_user_id=user.user_id,
        **values,
        input_snapshot_jsonb=data.input_snapshot,
        marks_jsonb=[m.model_dump(mode="json") for m in data.marks],
        summary_jsonb=data.summary,
    )
    db.add(row)
    await db.flush()
    response = run_response(row)
    await db.commit()
    return response


async def list_runs(
    db: AsyncSession, user: CurrentUser, project_id: UUID, sheet_key: str | None, **kwargs: Any
) -> tuple[list[ShiftRunSummaryResponse], int]:
    await get_team_project(db, project_id, user)
    filters = [ShiftRun.project_id == project_id]
    if sheet_key is not None:
        filters.append(ShiftRun.sheet_key == sheet_key)
    rows, total = await page(db, ShiftRun, filters, **kwargs)
    return [
        ShiftRunSummaryResponse.model_validate(
            {k: getattr(row, k) for k in ShiftRunSummaryResponse.model_fields}
        )
        for row in rows
    ], total
