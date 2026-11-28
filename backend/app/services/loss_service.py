from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, FieldErrorItem
from app.core.security import CurrentUser
from app.models.tables import LossCase
from app.repositories.resources import (
    get_child,
    get_sheet,
    get_team_project,
    page,
    update_versioned,
)
from app.schemas.losses import LossCaseCreateRequest, LossCaseResponse, LossCaseUpdateRequest


def loss_response(row: LossCase) -> LossCaseResponse:
    return LossCaseResponse.model_validate(
        {
            key: getattr(row, "analysis_jsonb" if key == "analysis" else key)
            for key in LossCaseResponse.model_fields
        }
    )


async def create(
    db: AsyncSession, user: CurrentUser, project_id: UUID, data: LossCaseCreateRequest
) -> LossCaseResponse:
    await get_team_project(db, project_id, user, "losses:write", lock=True)
    await get_sheet(db, project_id, data.sheet_key)
    existing = await db.get(LossCase, data.id) if data.id is not None else None
    if existing is not None:
        raise AppError(
            409, "RESOURCE_ALREADY_EXISTS", "Карточка с таким идентификатором уже существует."
        )
    values = data.model_dump(exclude={"id", "analysis"})
    if data.id:
        values["id"] = data.id
    row = LossCase(
        project_id=project_id,
        **values,
        analysis_jsonb=data.analysis.model_dump(mode="json", exclude_none=True),
    )
    db.add(row)
    await db.flush()
    response = loss_response(row)
    await db.commit()
    return response


async def update_loss(
    db: AsyncSession,
    user: CurrentUser,
    project_id: UUID,
    loss_id: UUID,
    data: LossCaseUpdateRequest,
) -> LossCaseResponse:
    await get_team_project(db, project_id, user, "losses:write")
    row = await get_child(db, LossCase, project_id, loss_id)
    if (
        row.analysis_jsonb.get("rootIshikawaBranch") is not None
        and "rootIshikawaBranch" not in data.analysis.model_fields_set
    ):
        raise AppError(
            422,
            "VALIDATION_ERROR",
            "Обновите приложение перед изменением карточки с корнем Исикавы.",
            field_errors=[
                FieldErrorItem(
                    field="analysis.rootIshikawaBranch",
                    message="Обновите приложение перед изменением карточки с корнем Исикавы.",
                    code="ROOT_SOURCE_REQUIRED",
                )
            ],
        )
    await update_versioned(
        db,
        row,
        user.team_id,
        data.expected_version,
        {
            **data.model_dump(exclude={"expected_version", "analysis"}),
            "analysis_jsonb": data.analysis.model_dump(mode="json", exclude_none=True),
        },
    )
    response = loss_response(row)
    await db.commit()
    return response


async def remove(db: AsyncSession, user: CurrentUser, project_id: UUID, loss_id: UUID) -> None:
    await get_team_project(db, project_id, user, "losses:write")
    row = await get_child(db, LossCase, project_id, loss_id)
    await db.delete(row)
    await db.commit()


async def list_losses(
    db: AsyncSession,
    user: CurrentUser,
    project_id: UUID,
    sheet_key: str | None,
    status: str | None,
    **kwargs: Any,
) -> tuple[list[LossCaseResponse], int]:
    await get_team_project(db, project_id, user)
    filters = [LossCase.project_id == project_id]
    if sheet_key is not None:
        filters.append(LossCase.sheet_key == sheet_key)
    if status is not None:
        filters.append(LossCase.status == status)
    rows, total = await page(db, LossCase, filters, **kwargs)
    return [loss_response(row) for row in rows], total
