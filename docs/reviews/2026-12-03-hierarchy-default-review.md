# Independent backend current-default activation review — 2026-12-03

**Verdict: APPROVED for the bounded default-factory/source seam, with an explicit integration-verification limit.** No actionable code defect was found. The independent PostgreSQL/API rerun did not start because automatic permission approval timed out twice; it is not reported as passing. This report does not reopen the previously accepted H2 review or approve H3B/H4.

## Scope

Root authored and froze the reviewed backend default changes. Read:

- `backend/app/seed/defaults.py`: added `current_empty_sheet()` and clarified the unchanged legacy factory.
- `backend/app/services/project_service.py`: only the import and empty-create factory selection changed relative to accepted H2.
- New `backend/tests/test_current_document_default.py` (two real API cases).
- Accompanying fixture-only diffs in `test_document_version_rejection.py`, `test_hierarchy_and_versions.py`, `test_numeric_and_sheet_integrity.py`, `test_runs_and_div0.py`, `test_projects_and_validation.py`, `test_loss_root_sources.py`.

Frontend migration review remains unchanged in `2026-12-03-hierarchy-client-migration-review.md`, already accepted and committed as d53d89f. Frontend H3B changes were not read or reviewed during this addendum.

## Findings and assessment

**No Blocker/Major/Minor finding in the inspected default seam.**

1. `defaults.py:134–137` creates a fresh legacy v2 model, dumps a validated copy with aliases/only-set fields, and validates a new `ProcessSheetV3` after changing only `schemaVersion`. It does not mutate legacy objects, synthesize hierarchy or add any production inputs. The existing `empty_sheet()` and concrete v2 `ProcessSheet` alias are preserved for legacy seeds/snapshot fixtures.
2. `project_service.py:134` uses the current factory only when no import document is selected. Explicit v2 imports retain their supplied v2 sheets and envelope; accepted H2 already derives `Project.schema_version` explicitly from the selected document/sheet and records each sheet version explicitly. There is no dependency on changing the SQL server default from 2 to make new empty projects use v3.
3. The new API cases check new-empty v3 root/sheets, absent H and GET roundtrip, plus preservation of explicit v2 import and source data. Existing future/mismatch/history cases deliberately import an actual legacy v2 fixture instead of accidentally becoming v3 when the default changes. Run test helpers derive outer schema from the exact submitted snapshot. Root import fixture metadata now matches current source sheets. Inspected fixture diffs do not change numeric expectations or remove assertions.
4. No SQL/model/migration/data-rewrite change is part of this default activation diff. Existing tenant/RBAC/OCC service logic is not changed by the seam.

## Independent checks actually completed

- Executed direct Python factory probes: concrete `ProcessSheet is ProcessSheetV2`; legacy remains v2; current factory returns `ProcessSheetV3`/3; its serialized data equals the legacy data with only `schemaVersion` changed; hierarchy is absent from both the serialized current result and `model_fields_set`; editing the returned current model does not affect the legacy object or a later fresh factory call: **PASS**, exit 0.
- `.venv/bin/ruff check app/seed/defaults.py app/services/project_service.py tests/test_current_document_default.py tests/test_document_version_rejection.py tests/test_hierarchy_and_versions.py tests/test_loss_root_sources.py tests/test_numeric_and_sheet_integrity.py tests/test_projects_and_validation.py tests/test_runs_and_div0.py`: **All checks passed**, exit 0.
- `.venv/bin/mypy app`: **no issues in 40 source files**, exit 0.
- `git diff --check -- backend`: no whitespace errors.

## Integration rerun limitation

Attempted a narrow real-PostgreSQL replay of:

```text
.venv/bin/python -m pytest -q --tb=short --show-capture=no --maxfail=1 tests/test_current_document_default.py tests/test_document_version_rejection.py tests/test_runs_and_div0.py tests/test_loss_root_sources.py tests/test_hierarchy_and_versions.py::test_upgrade_preserves_old_runs_losses_and_rejects_downgrade_atomically
```

Both the original request and the one permitted retry failed before process creation: **automatic permission approval review did not finish before its deadline**. This was a permission-review infrastructure timeout, not a test failure or a conclusion that the action was unsafe. No DB connection/schema mutation was performed by either attempted command. The intended target was exclusively the previously verified test PostgreSQL at `127.0.0.1:55440`, using the existing random `test_*` fixtures, with credentials kept in memory and not logged.

The author's frozen full-suite result **167/167 PASS** was reported to the reviewer but was not independently replayed here and is not represented as the reviewer's execution evidence. Runtime/integration acceptance must retain that distinction. No further permission retry was attempted; the unaffected source/factory/static checks above were completed.

The reviewer changed only this report. No production/test/frontend source, container lifecycle, DB reset, schema layout or commit was modified. Approval is limited to the reviewed default source seam; durable hierarchy application, invalid-H editing guards, revision-bound snapshots and UI acceptance remain separate gates.
