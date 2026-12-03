"""Bounded presentation hierarchy; it never becomes an executable production graph."""

from typing import Annotated

from pydantic import Field, ValidationError, field_validator

from app.schemas.common import DocumentModel

HierarchyKey = Annotated[str, Field(strict=True, min_length=1, max_length=64)]
# Match String.prototype.trim used by the frontend; Python str.strip also removes NEL.
_TRIM_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)


class ProcessContainer(DocumentModel):
    id: HierarchyKey
    title: Annotated[str, Field(strict=True, min_length=1, max_length=200)]
    parentContainerId: HierarchyKey | None
    memberEntityIds: list[HierarchyKey] = Field(strict=True, max_length=6000)

    @field_validator("id", "title", "parentContainerId")
    @classmethod
    def nonblank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip(_TRIM_WHITESPACE):
            raise ValueError("Название и идентификаторы контейнера не могут быть пустыми.")
        return value

    @field_validator("memberEntityIds")
    @classmethod
    def nonblank_members(cls, values: list[str]) -> list[str]:
        if any(not value.strip(_TRIM_WHITESPACE) for value in values):
            raise ValueError("Идентификатор участника не может быть пустым.")
        return values


class ProcessHierarchy(DocumentModel):
    containers: list[ProcessContainer] = Field(strict=True, min_length=1, max_length=1000)


def _invalid(path: tuple[str | int, ...], message: str) -> None:
    raise ValidationError.from_exception_data(
        "ProcessHierarchy",
        [
            {
                "type": "value_error",
                "loc": path,
                "input": None,
                "ctx": {"error": ValueError(message)},
            }
        ],
    )


def validate_hierarchy(
    hierarchy: ProcessHierarchy, source_ids: set[str], eligible_ids: set[str]
) -> None:
    """Check ownership, references, cycles, depth and transitive nonemptiness without writes."""
    containers = hierarchy.containers
    by_id: dict[str, ProcessContainer] = {}
    indices: dict[str, int] = {}
    owners: set[str] = set()
    member_count = 0
    for index, item in enumerate(containers):
        path: tuple[str | int, ...] = ("hierarchy", "containers", index)
        if item.id in by_id or item.id in source_ids:
            _invalid((*path, "id"), "Идентификатор контейнера должен быть уникальным на листе.")
        by_id[item.id] = item
        indices[item.id] = index
        member_count += len(item.memberEntityIds)
        if member_count > 6000:
            _invalid((*path, "memberEntityIds"), "Состав иерархии превышает 6000 участников.")
        for member_index, member in enumerate(item.memberEntityIds):
            member_path = (*path, "memberEntityIds", member_index)
            if member not in eligible_ids:
                _invalid(
                    member_path, "Участник должен быть существующим РМ или производственным узлом."
                )
            if member in owners:
                _invalid(member_path, "Производственная сущность входит только в один контейнер.")
            owners.add(member)

    depths: dict[str, int] = {}
    for item in containers:
        path = ("hierarchy", "containers", indices[item.id], "parentContainerId")
        if item.parentContainerId is not None and item.parentContainerId not in by_id:
            _invalid(path, "Родительский контейнер отсутствует на листе.")
    for item in containers:
        path = ("hierarchy", "containers", indices[item.id], "parentContainerId")
        visited: set[str] = set()
        current: ProcessContainer | None = item
        while current is not None:
            if current.id in visited:
                _invalid(path, "Иерархия контейнеров содержит цикл.")
            visited.add(current.id)
            if len(visited) > 32:
                _invalid(path, "Глубина иерархии не должна превышать 32 уровня.")
            current = by_id[current.parentContainerId] if current.parentContainerId else None
        depths[item.id] = len(visited)

    counts = {item.id: len(item.memberEntityIds) for item in containers}
    for item in sorted(containers, key=lambda item: depths[item.id], reverse=True):
        if counts[item.id] == 0:
            _invalid(
                ("hierarchy", "containers", indices[item.id]),
                "Контейнер должен содержать производственную сущность прямо или через потомков.",
            )
        if item.parentContainerId is not None:
            counts[item.parentContainerId] += counts[item.id]
