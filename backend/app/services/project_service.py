"""Atomic project/sheet saves; loss cases have a separate concurrency domain."""

from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, FieldErrorItem
from app.core.security import CurrentUser
from app.models.tables import AcceptanceCheck, LossCase, Project, ProjectSheet
from app.repositories.resources import (
    authorize,
    delete_sheets,
    get_team_project,
    page,
    update_versioned,
    version_conflict_error,
)
from app.schemas.losses import LossCaseCreateRequest, LossDocument
from app.schemas.projects import (
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectListItemResponse,
    ProjectUpdateRequest,
    VersionedProcessSheet,
    validate_process_sheet,
)
from app.seed.defaults import current_empty_sheet


def sheet_record(project_id: UUID, sheet: VersionedProcessSheet, order: int) -> ProjectSheet:
    data = sheet.model_dump(mode="json", by_alias=True, exclude_unset=True)
    shift = sheet.shiftConfig
    return ProjectSheet(
        project_id=project_id,
        sheet_key=sheet.id,
        name=sheet.name,
        sort_order=order,
        schema_version=sheet.schemaVersion,
        view_level=sheet.viewLevel,
        shift_label=shift.shiftLabel,
        duration_min=shift.durationMin,
        takt_sec=shift.taktSec,
        target_output=shift.targetOutput,
        vpp_limit_min=shift.vppLimitMin,
        time_unit_confirmed=shift.timeUnitConfirmed,
        shift_config_jsonb={**data["shiftConfig"], "testDivZeroMode": sheet.testDivZeroMode},
        graph_jsonb={
            k: data[k] for k in ("groups", "nodes", "edges", "stickies", "hierarchy") if k in data
        },
        manual_marks_jsonb=data["manualMarks"],
        nzp_jsonb=data["nzpItems"],
        finance_jsonb=data["finance"],
        safety_personnel_jsonb={"safety": data["safety"], "personnel": data["personnel"]},
    )


def sheet_document(row: ProjectSheet) -> VersionedProcessSheet:
    shift = {k: v for k, v in row.shift_config_jsonb.items() if k != "testDivZeroMode"}
    return validate_process_sheet(
        {
            "id": row.sheet_key,
            "name": row.name,
            "schemaVersion": row.schema_version,
            "viewLevel": row.view_level,
            "shiftConfig": shift,
            **row.graph_jsonb,
            "manualMarks": row.manual_marks_jsonb,
            "nzpItems": row.nzp_jsonb,
            "finance": row.finance_jsonb,
            **row.safety_personnel_jsonb,
            "testDivZeroMode": row.shift_config_jsonb.get("testDivZeroMode", False),
        }
    )


def project_summary(row: Project, sheets_count: int) -> ProjectListItemResponse:
    return ProjectListItemResponse(
        **{
            key: getattr(row, key)
            for key in ProjectListItemResponse.model_fields
            if key != "sheets_count"
        },
        sheets_count=sheets_count,
    )


def loss_document(row: LossCase) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "sheetId": row.sheet_key,
        "nodeOrEdgeId": row.node_or_edge_id,
        "nodeTitle": row.node_title,
        "mudaType": row.muda_type,
        "observation": row.observation,
        **row.analysis_jsonb,
        "status": row.status,
        "version": row.version,
        "updatedAt": row.updated_at.isoformat(),
    }


async def detail(db: AsyncSession, row: Project) -> ProjectDetailResponse:
    sheets = list(
        await db.scalars(
            select(ProjectSheet)
            .where(ProjectSheet.project_id == row.id)
            .order_by(ProjectSheet.sort_order)
        )
    )
    losses = await db.scalars(
        select(LossCase)
        .where(LossCase.project_id == row.id)
        .order_by(LossCase.created_at, LossCase.id)
    )
    return ProjectDetailResponse(
        **project_summary(row, len(sheets)).model_dump(),
        compare_baseline_sheet_id=row.compare_baseline_sheet_id,
        sheets=[sheet_document(s) for s in sheets],
        losses=[LossDocument.model_validate(loss_document(loss)) for loss in losses],
    )


async def create(
    db: AsyncSession, user: CurrentUser, data: ProjectCreateRequest
) -> ProjectDetailResponse:
    authorize(user, "projects:write")
    if data.source == "template":
        raise AppError(
            400, "BAD_REQUEST", "Встроенные шаблоны пока недоступны. Создайте пустой проект."
        )
    document = data.initial_document if data.source == "import" else None
    sheets = document.sheets if document else [current_empty_sheet()]
    project = Project(
        team_id=user.team_id,
        name=data.name,
        schema_version=document.schemaVersion if document else sheets[0].schemaVersion,
        template_code=document.templateCode if document else "empty",
        active_sheet_id=document.activeSheetId if document else sheets[0].id,
        compare_baseline_sheet_id=document.compareBaselineSheetId if document else None,
    )
    db.add(project)
    await db.flush()
    db.add_all([sheet_record(project.id, sheet, i) for i, sheet in enumerate(sheets)])
    if document:
        for imported_loss in document.losses:
            loss = imported_loss.model_dump(mode="json", exclude_unset=True)
            # Imported identity never grants access to any existing project or team.
            analysis_keys = {
                "whys",
                "rootWhyIndex",
                "rootIshikawaBranch",
                "ishikawa6M",
                "d3Containment",
                "d5Action",
                "targetMetric",
                "d8Standardization",
                "linkedOptimizationAction",
            }
            payload = LossCaseCreateRequest.model_validate(
                {
                    "sheet_key": loss.get("sheetId"),
                    "node_or_edge_id": loss.get("nodeOrEdgeId"),
                    "node_title": loss.get("nodeTitle"),
                    "muda_type": loss.get("mudaType"),
                    "observation": loss.get("observation"),
                    "status": loss.get("status"),
                    "analysis": {k: v for k, v in loss.items() if k in analysis_keys},
                }
            )
            if payload.sheet_key not in {s.id for s in sheets}:
                raise AppError(
                    422, "VALIDATION_ERROR", "Карточка потерь ссылается на отсутствующий лист."
                )
            values = payload.model_dump(exclude={"id", "analysis"})
            db.add(
                LossCase(
                    project_id=project.id,
                    **values,
                    analysis_jsonb=payload.analysis.model_dump(mode="json", exclude_none=True),
                )
            )
    await db.flush()
    response = await detail(db, project)
    await db.commit()
    return response


async def list_projects(
    db: AsyncSession, user: CurrentUser, *, limit: int, offset: int, sort_by: str, sort_order: str
) -> tuple[list[ProjectListItemResponse], int]:
    rows, total = await page(
        db,
        Project,
        [Project.team_id == user.team_id],
        limit=limit,
        offset=offset,
        sort_by=sort_by,
        sort_order=sort_order,
    )
    count_rows = (
        await db.execute(
            select(ProjectSheet.project_id, func.count())
            .where(ProjectSheet.project_id.in_([p.id for p in rows]))
            .group_by(ProjectSheet.project_id)
        )
    ).all()
    counts: dict[UUID, int] = {project_id: count for project_id, count in count_rows}
    return [project_summary(p, counts.get(p.id, 0)) for p in rows], total


async def update_project(
    db: AsyncSession, user: CurrentUser, project_id: UUID, data: ProjectUpdateRequest
) -> ProjectDetailResponse:
    project = await get_team_project(db, project_id, user, "projects:write", lock=True)
    if project.version != data.expected_version:
        raise version_conflict_error(project)
    if project.schema_version > data.schema_version:
        message = "Сохранённый проект новой версии нельзя заменить документом старой версии."
        raise AppError(
            422,
            "UNSUPPORTED_SCHEMA_VERSION",
            message,
            field_errors=[
                FieldErrorItem(
                    field="schema_version", message=message, code="UNSUPPORTED_SCHEMA_VERSION"
                )
            ],
        )
    linked_loss = await db.scalar(
        select(LossCase.id)
        .where(
            LossCase.project_id == project_id,
            LossCase.sheet_key.not_in([sheet.id for sheet in data.sheets]),
        )
        .limit(1)
    )
    if linked_loss is not None:
        message = "Сначала удалите карточки потерь удаляемого листа."
        raise AppError(
            422,
            "VALIDATION_ERROR",
            message,
            field_errors=[FieldErrorItem(field="sheets", message=message, code="SHEET_HAS_LOSSES")],
        )
    await update_versioned(
        db,
        project,
        user.team_id,
        data.expected_version,
        data.model_dump(exclude={"expected_version", "sheets"}),
    )
    await delete_sheets(db, project_id)
    db.add_all([sheet_record(project_id, sheet, i) for i, sheet in enumerate(data.sheets)])
    await db.flush()
    response = await detail(db, project)
    await db.commit()
    return response


async def remove(db: AsyncSession, user: CurrentUser, project_id: UUID) -> None:
    project = await get_team_project(db, project_id, user, "projects:delete", lock=True)
    # Delete audit records first: run references are intentionally ON DELETE RESTRICT.
    await db.execute(delete(AcceptanceCheck).where(AcceptanceCheck.project_id == project_id))
    await db.delete(project)
    await db.commit()
