from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.common import DocumentModel, Key


class Ishikawa(DocumentModel):
    Люди: str
    Оборудование: str
    Материалы: str
    Методы: str
    Среда: str
    Измерения: str


class LossAnalysis(DocumentModel):
    whys: list[str] = Field(max_length=5)
    rootWhyIndex: int = Field(ge=-1, le=4)
    rootIshikawaBranch: Literal[
        "Люди", "Оборудование", "Материалы", "Методы", "Среда", "Измерения"
    ] | None = None
    ishikawa6M: Ishikawa
    d3Containment: str
    d5Action: str
    targetMetric: Literal["vpp", "output", "nzp"]
    d8Standardization: str
    linkedOptimizationAction: Literal["pei_batch_1", "rebalance_bottleneck", "custom"] | None = None

    @model_validator(mode="after")
    def root_valid(self) -> Self:
        if self.rootWhyIndex >= len(self.whys):
            raise ValueError("Индекс корневой причины вне списка причин.")
        if self.rootIshikawaBranch is not None:
            if self.rootWhyIndex != -1:
                raise ValueError("Выберите корень либо из 5 почему, либо из Исикавы.")
            if not getattr(self.ishikawa6M, self.rootIshikawaBranch).strip():
                raise ValueError("Выбранная ветка Исикавы должна содержать текст.")
        return self


class LossFields(DocumentModel):
    node_or_edge_id: Key
    node_title: str = Field(max_length=200)
    muda_type: Literal[
        "Перепроизводство",
        "Избыточные запасы",
        "Излишняя транспортировка",
        "Лишние движения",
        "Избыточная обработка",
        "Брак и переделка",
        "Ожидание",
    ]
    observation: str = Field(max_length=10000)
    analysis: LossAnalysis
    status: Literal["draft", "applied"] = "draft"


class LossCaseCreateRequest(LossFields):
    id: UUID | None = None
    sheet_key: Key


class LossCaseUpdateRequest(LossFields):
    expected_version: int = Field(ge=1)


class LossCaseResponse(LossFields):
    id: UUID
    project_id: UUID
    sheet_key: str
    version: int
    created_at: datetime
    updated_at: datetime


class LossDocument(LossAnalysis):
    id: UUID
    sheetId: Key
    nodeOrEdgeId: Key
    nodeTitle: str = Field(max_length=200)
    mudaType: str = Field(max_length=64)
    observation: str = Field(max_length=10000)
    status: Literal["draft", "applied"]
    version: int | None = Field(default=None, ge=1)
    updatedAt: str | None = None
