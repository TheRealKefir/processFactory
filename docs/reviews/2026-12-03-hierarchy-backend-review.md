# Independent H2 backend review — 2026-12-03

**Current verdict: APPROVED — H2 backend only.** H2-R1 was corrected by the implementation owner and independently rechecked below. The initial CHANGES_REQUESTED finding and evidence are preserved as review history. No production/test changes were made by the reviewer.

## Reviewed scope

Reviewed the working-tree H2 diff and full affected implementations:

- `backend/app/schemas/hierarchy.py` (new)
- `backend/app/schemas/projects.py`
- `backend/app/schemas/runs.py`
- `backend/app/services/project_service.py`
- `backend/app/core/errors.py`
- `backend/tests/test_hierarchy_and_versions.py` (new)
- `backend/tests/test_document_version_rejection.py`

Compared against ADR-0006 §§3, 5–7 and read the unchanged project routes, scoped repository/OCC helpers, run service, JSON guard, seed and PostgreSQL fixtures as dependency context. H2 was authored by root, independently of this reviewer. The deliberately deferred empty-sheet/frontend default switch remains schema2 until coordinated H1B/H3 activation; this is not a finding.

## Initial finding — closed by re-review below

### H2-R1 — Major: stale downgrade can bypass the required 409 conflict response

**Location:** `backend/app/services/project_service.py:216–244`, especially the version-equality condition at line 216 and the linked-loss refusal at lines 228–242 before `update_versioned`.

**Condition:** The saved project is schema3 at server version 2 and contains sheets A+B, with a loss card attached to B. An older client submits a structurally valid schema2 document at `expected_version=1` containing only A. This is a stale snapshot, not an authorized deletion based on the current version.

**Actual:** The downgrade check is skipped because versions differ. The linked-loss query then returns **422 `VALIDATION_ERROR`, field code `SHEET_HAS_LOSSES`**, before OCC can return 409. A client receives a deletion-validation failure instead of the conflict envelope and server-version metadata required to resolve its stale document. ADR §6.4 explicitly retains 409 for stale versions.

**Independent evidence:** Executed a real ASGI/API probe using the existing `db_factory` and `client` fixtures on PostgreSQL `127.0.0.1:55440`, within a generated `test_*` schema. It imported a two-sheet v3 project, attached a loss to B, advanced the project to version 2 and submitted the stale v2 one-sheet PUT described above. Result:

```json
{"status":422,"code":"VALIDATION_ERROR","field_codes":["SHEET_HAS_LOSSES"],"no_writes":true}
```

The complete project/project-list/loss/run GET state before and after refusal was equal. Thus persistence remains safe in this reproduction, but conflict behavior is incorrect. The current suite tests stale downgrade only when its sheets do not trigger the linked-loss branch.

**Required correction:** Immediately after scoped authorization and the existing project row lock, reject an unequal `expected_version` with the canonical 409 `VERSION_CONFLICT` envelope and `server_version`/`server_updated_at` metadata. Do this before downgrade and linked-loss checks. Retain the later atomic `update_versioned` guard and existing tenant/RBAC ordering. Add an integration regression for this combination and verify that current-version downgrade still returns 422 `UNSUPPORTED_SCHEMA_VERSION`, current-version linked-loss deletion still returns 422 `SHEET_HAS_LOSSES`, and every rejected request leaves state unchanged.

## Independent verification

- Full backend suite, from `backend`: `.venv/bin/python -m pytest -q --tb=short --show-capture=no --maxfail=1` with an in-memory `TEST_DATABASE_URL` targeting only the existing isolated PostgreSQL on `127.0.0.1:55440`, public test user/database `process_factory_test`, and the configured password read without logging it: **161 passed in 18.42s**, exit 0.
- `.venv/bin/ruff check app`: **All checks passed**, exit 0.
- `.venv/bin/mypy app`: **no issues in 40 source files**, exit 0.
- Read-only schema probes: a valid physical DAG A→B→C with nonconvex container `{A,C}` remains accepted; malformed/future tags `4`, `"3"`, `null`, `true`, `3.5` are rejected: **PASS**.
- Real API/OCC edge probe above: **finding reproduced**, no persisted changes after refusal.
- `git diff --check -- backend`: no whitespace errors.

The first full-suite attempt inside the restricted sandbox could not open TCP to the local test server (`Operation not permitted`; 100 non-DB tests passed, 59 fixture errors and 2 DB-dependent failures). It was not treated as a code failure or as successful integration evidence. The authorized network rerun above completed the entire suite successfully. No preview/acceptance database, container lifecycle operation, database reset, migration source or production source was changed. Fixture-created random schemas were cleaned up by their existing finalizers.

## Assessment and limits

- **Architecture:** H remains presentation-only. Its IDs are checked against physical object IDs but never inserted into executable adjacency. The validator enforces strict fields, eligible direct membership, unique ownership, parent references/cycles, 32-level depth, transitive nonemptiness and bounded sizes. No SQL-layout or bulk-data rewrite is introduced.
- **Compatibility:** `ProcessSheet` remains the concrete v2 class; the separate tagged `VersionedProcessSheet` plus `TypeAdapter` covers runtime persistence and run validation. Current empty-sheet defaults stay v2 intentionally. V3 null/empty H is rejected; absent H survives `exclude_unset` and the graph JSONB whitelist. Import versions are set explicitly and mixed envelopes are rejected.
- **Snapshots:** New run creates validate known outer versions 2/3 and snapshot-version equality. Snapshot dictionaries/hashes are stored without hierarchy migration; historical metadata does not inherit the create-only outer-version restriction. Existing v2/engine2.0/2.1 cases remain covered.
- **Security/atomicity:** Scoped project access/RBAC and the row lock are retained; schema rejection occurs before writes, and the suite includes hierarchy readonly/cross-team and no-write cases. The new full-PUT `DocumentModel` guard covers the combined document rather than each sheet independently. Unicode presence uses an explicit ECMAScript-trim set without normalizing source text. No new auth, SQL interpolation or external integration was added.
- **Performance:** Hierarchy work is bounded to 1000 containers, depth 32 and 6000 members; no query-per-container path was added. The sole blocking issue at initial review was the OCC-response precedence above; its closure is documented below. Frontend activation, durable H commands/undo and UI acceptance are outside H2 review.

Production changes and regressions belong to the implementation owner. The initial green 161-test baseline did not close H2-R1; the following independent re-review supplies the required correction evidence.

## Re-review — H2-R1 CLOSED, H2 APPROVED (2026-12-03)

Re-read the frozen correction and the four new API regression cases. The additional reviewed production file is `backend/app/repositories/resources.py`; production/test sources remained read-only for this reviewer.

- `project_service.py:216–219` now acquires the same tenant-scoped/RBAC-checked row lock, then rejects a mismatched expected version before either the downgrade or linked-loss query. Foreign/checker behavior is not reordered ahead of authorization.
- `resources.py:87–94` extracts the existing canonical 409 construction into `version_conflict_error(row)`: status, code, Russian message and both metadata fields are unchanged. `resources.py:97–118` retains the original atomic conditional SQL update, refresh and post-SQL conflict check, now using the same factory. The early preflight does not replace the atomic guard.
- `test_hierarchy_and_versions.py:395–442` exercises schema2/schema3 × stale/current against a project whose omitted second sheet owns a loss. Both stale cases require 409 `VERSION_CONFLICT` plus exact current server-version/timestamp metadata. Current v2 downgrade requires 422 `UNSUPPORTED_SCHEMA_VERSION`; current v3 deletion still requires 422 `SHEET_HAS_LOSSES`. Every case compares the full before/after persisted GET state.
- The expected timestamp converts the API's `Z` representation with `datetime.fromisoformat(...).isoformat()`, matching the factory's already-existing `+00:00` representation of the same instant. This is a correction to the new test expectation, not a changed API contract or weakened version assertion.

**Fresh independent verification after the final frozen source/test correction:**

| Check | Result |
| --- | --- |
| Full backend `.venv/bin/python -m pytest -q --tb=short --show-capture=no --maxfail=1` | **165 passed in 19.00s**, exit 0 |
| `.venv/bin/ruff check app` | **All checks passed**, exit 0 |
| `.venv/bin/mypy app` | **No issues in 40 source files**, exit 0 |
| `git diff --check -- backend` | No whitespace errors |

The complete suite was justified because the extracted factory is shared by project and loss-card OCC, not only the H2 path. It includes hierarchy/version regressions, concurrent writes, lifecycle/migrations, project/loss OCC and authorization/isolation. The run used only the previously verified isolated test PostgreSQL at `127.0.0.1:55440` through an in-memory credential-bearing environment value; fixtures created and cleaned their random `test_*` schemas. No credential was logged, and no preview/acceptance database or container lifecycle was touched.

**Remaining findings: none in the reviewed H2 scope.** H2-R1 is closed by actual source inspection and the successful new matrix within the full suite. Approval covers H2 DTOs, validation, persistence and the bounded OCC correction only. It does not activate v3 defaults, approve H1B/H3/durable UI commands, or claim UI acceptance.
