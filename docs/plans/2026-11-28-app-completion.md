# Working Application Completion Plan

> **For agentic workers:** Codex execution: `workforce-orchestrator` assigns the owners below through collaboration tools, preserves existing edits, then runs QA and independent review. Dependencies are sequential; only disjoint ownership runs in parallel. The user has authorized execution; no additional plan-approval pause is required.

**Goal:** Turn the existing engine, backend and client foundation into a runnable, persistent, offline-capable production-process constructor with verified end-to-end workflows.

**Architecture:** Keep the existing React/TypeScript client, pure TypeScript calculation engine and layered FastAPI/PostgreSQL backend. Compose the engine behind one public analysis API, build the interface on the existing owner-scoped stores and REST client, then verify the whole system on the single Nginx origin. Do not rewrite accepted foundations or duplicate financial/simulation logic in UI.

**Tech Stack:** Existing React 19, strict TypeScript/ES2023, Zustand, IndexedDB/idb, Vite/PWA, Vitest/fast-check, Playwright, Python/FastAPI, SQLAlchemy, Alembic and PostgreSQL 17 in Docker Compose.

**Spec:** `MASTER_SPEC_FOR_AGENTS.md` §§0, 4–7, 9; `docs/contracts/domain-and-engine.md`; `docs/contracts/api-and-db.md`; ADR-0001–0004; `docs/design/ux-flows-and-ia.md`; existing subsystem plans. `MASTER_SPEC_FOR_AGENTS_REVISED.md` is absent. The owner-approved scope note in the original implementation plan defers built-in industry templates: implement the generic constructor/import, return `{ "items": [] }` from templates, and use synthetic fixtures in tests.

## Global Constraints

- Preserve accepted versioned domain/API contracts. ADR-0005 explicitly advanced the Q0 engine to `2.1.0-provisional` with `schemaVersion = 2`; the earlier `2.0.0-provisional` baseline remains historical. ADR-0006 is a proposal only: no schema3 write until its prerequisite VERSION gate and separate technical acceptance. Other proposed contract changes go to the architect/orchestrator before implementation.
- Engine: no React, DOM, Node ambient types, network, storage, randomness or current time; preserve `lib: ["ES2023"]`, `types: []`.
- No branching on project/sheet/template IDs or names; no hardcoded outputs; no `duration / staff` mutation. CP is a lower bound, not simulated VPP.
- DES requires explicit finite integer `warehouse.stockQty` (or low-level `sourceUnitsById`); target/takt never creates material. Unsupported models remain diagnosed and `PROVISIONAL`.
- Unset values remain distinct from zero. Invalid input is preserved; no silent coercion/rounding to make the engine/API accept it.
- Russian UI and errors; accessible keyboard/focus, responsive 360/768/1280+ widths, 20 px canvas grid. No decorative gradients, arbitrary cards or unjustified animation.
- Tenant/owner isolation, memory-only access tokens, server RBAC, independent loss OCC and project OCC remain intact. A 409 never silently overwrites another revision.
- No destructive Git/DB actions, global configuration changes or production deployment. Do not commit unrelated existing dirty files.

## Review Focus

1. Missing/unsupported stock, invalid graph or invalid financial input must not crash the editor or display fabricated zero results as valid (Task 1, Task 4).
2. Manual facts, DES forecasts and zero-output demonstration must remain distinct through finance, charts, run upload and acceptance (Tasks 1, 3, 5).
3. Auth/owner transitions, refresh races and offline create/delete must not leak data or block later writes (Task 2, Task 3, Task 7).
4. Optimization must preserve material topology, all step IDs, order, locks and technology constraints; unavailable safe moves must be explained (Task 1, Task 5).
5. Reload/offline/service-worker updates, mobile panels and invalid form drafts must retain work and expose recovery actions (Tasks 4–7).

## Baseline and execution order

The existing tree already contains DES, metrics, finance, API/backend and client state modules; old README/PROGRESS claims of their absence are stale. The latest orchestrator baseline had frontend typecheck passing and 373/376 tests passing. Backend `.venv` exists; the latest delegated run had 7 passing tests and 15 skipped because no test database was configured. Neither skipped tests nor historical subsystem approvals satisfy release acceptance.

Order: (1) accept existing DES/metrics and finish engine; (2) fix client regressions; in parallel independently prepare UX→UI→UX review and database/infra verification. Then (3) extend client transport, (4) implement editor/app, (5) implement metrics/8D/optimizer integration, (6) live/PWA integration, (7) independent acceptance and fixes. Tasks 1 and 2 may run concurrently because their files do not overlap. UI implementation begins only after the design handoff and public engine API are ready.

## Task 1 — Public engine analysis and safe optimization

**Owner:** `senior-developer`. **Owned paths:** create `frontend/src/engine/analysis.ts`, `index.ts`, `optimizer.ts`, `__tests__/analysis.test.ts`, `optimizer.test.ts`, `engine.property.test.ts`. Existing engine implementation changes require an explicit defect and reassignment by the orchestrator; do not edit `types/domain.ts`, API/store, backend or fixtures just to alter expected outputs.

**Interfaces:** `analysis.ts` imports validator, CP, DES, finance and metrics; `optimizer.ts` imports `analysis.ts`; `index.ts` is a public export facade. Never import the facade from those implementations, avoiding an analysis↔optimizer cycle.

```ts
export function analyzeSheet(sheet: ProcessSheet, calculatedAt?: string): SheetAnalysisResult;
export function proposeOptimizations(sheet: ProcessSheet): OptimizationProposal[];
export function applyOptimizationProposal(
  sheet: ProcessSheet, proposalId: string, newSheetId: string, newSheetName: string,
): ProcessSheet;
```

These signatures and return types come from original Task 4; do not extend frozen result types. Re-export required domain result types and existing useful engine functions from `index.ts` without changing their signatures.

**Analysis composition conventions:**

- Validate/normalize once; graph errors prevent DES and CP. Merge diagnostics deterministically, deduplicate identical entries and partition by severity into `validation`, `errors`, `warnings`.
- For a valid graph run CP and `runDiscreteSimulation(graph, sheet)` using declared stock. Catch the existing `SimulationInputError`, merge its diagnostics and set `simulation: null`; never replace it with a successful zero-output simulation. Unexpected programming errors remain visible, not silently converted into success.
- Resolve effective output with existing `resolveMetricsOutput`, then call `calculateNzp`, `calculateFinance` and `computeMetricsAndBzp` with the same source. In auto mode without a usable simulation, `effectiveValidOutput = null`; incomplete manual input stays null. A valid complete manual fact remains usable separately from an unavailable forecast. Test-zero deliberately yields 0 without overwriting original input.
- `outputStatus = 'INVALID_GRAPH'` when validation errors block the graph; otherwise `'INCOMPLETE_MANUAL_DATA'` for incomplete manual facts; otherwise `'OK'`. This narrow enum does not express unsupported DES: `simulation === null` plus diagnostics is the mandatory UI/run-upload gate. `'OK'` alone never proves a forecast exists.
- When the contract requires numeric fields but their calculation is blocked (`simulatedValidOutput`, `simulatedRawOutput`, unavailable personnel/BZP/finance fields), safe finite placeholders are storage-only. Pair them with `simulation: null`/error diagnostics and never render/upload them as measured zeros. `unitCostRub`, VPP and effective output use their existing null representation. Invalid finance/NZP returns an unavailable diagnostic result, not an exception that loses the user's draft; no input is repaired for calculation.
- `calculatedAt` is supplied from the client boundary. Omitted value uses an empty string meaning not supplied; never call `Date.now` or invent a measurement time. `inputHash` and results remain independent of supplied timestamp; `isProvisional = true`.

**Allowed optimization operations:**

- `pei_batch_1` clones the sheet and changes only eligible inter-station material edges with `batchSize > 1` to 1. Preserve transport method/time, logists, costs, stock, all steps and other parameters. List technological feasibility as a precondition and require user confirmation in UI; never infer universal hand-transfer 2 seconds or remove logistics.
- `rebalance_bottleneck` is a deterministic candidate minimizing maximum demand load; tie-break by VPP then stable IDs. Initial safe support: serial step groups without measured elapsed overrides; transfer a boundary step only between directly adjacent groups on a single predecessor→successor chain, leaving both nonempty. Preserve order by moving a suffix to the successor prefix or predecessor suffix to the source prefix; renumber local step numbers consistently. Explicit dependency topology that cannot be preserved across groups is unsupported, not rewritten silently.
- Source/destination groups and moved steps must be unlocked, non-OTK and compatible in tooling/requiredSkill/quality constraints; an unproven capability is a reason to reject the move. Never move through a fork/join, erase steps, alter durations/resources, or reduce an elapsed override to manufacture improvement. Conservative refusal is valid; explain unmet preconditions, not an unconditional optimum.
- Revalidate/reanalyze both before and candidate. `before`, `after`, `delta`, `movedSteps` come from those analyses; null deltas remain null. No supported/beneficial safe candidate means `applicable: false`, an unchanged deep copy and a Russian explanation.
- Apply recomputes/selects a known applicable proposal, rejects unknown/inapplicable IDs, returns a deep copy with exactly the requested new ID/name; original input remains unchanged. Baseline comparison linking is a store/UI responsibility.

- [ ] Add meaningful red tests: public analysis composition, invalid graph, stock absent vs 0, manual incomplete vs forecast, zero demo, money/fastener preservation, timestamp-independent hash, no input mutation; optimization locks/unsupported dependencies and deterministic candidate selection.
- [ ] Implement the three public functions using existing modules; verify the emitted graph and every moved step ID.
- [ ] `cd frontend && npm test -- src/engine && npm run typecheck` passes; fast-check runs at least 100 finite DAGs twice with identical output/hash/marks/finance and no nonfinite numbers.
- [ ] QA and reviewer independently verify existing finite DES and metrics acceptance plus new composition/optimization before the orchestrator marks the engine gate passed.

## Task 2 — Repair existing client regressions

**Owner:** `frontend-developer` (client foundation assignment). **Owned paths:** `frontend/src/{api,storage,store}/**`; no UI/engine/package modifications concurrently.

**Interfaces:** preserve `createClientStores({ analyzeSheet, api?, databaseName? })`, `ProjectGateway`, auth callbacks and store method signatures.

- [ ] Reproduce the existing malformed-loss-response and offline create→delete outbox regressions without weakening assertions.
- [ ] Validate nonempty loss DTO fields at transport boundary; malformed successful responses become `ApiError(kind: 'invalid-response')`. Removing a never-submitted local loss must remove/coalesce its outbox operation without blocking a later project write.
- [ ] `cd frontend && npm test -- src/api src/storage src/store && npm run typecheck` passes. Regression coverage retains owner transitions, stale responses, recovery and all three 409 strategies.

## Task 3 — Complete transport and live server contracts

**Owner:** `frontend-developer`, after Task 2; same client paths plus `frontend/src/api/__tests__/liveContracts.test.ts`. **Backend owner:** `backend-developer`, only `backend/**`, with no simultaneous writer of those files.

**Interfaces:** add typed `ApiClient` operations for project list/create/delete, template list, run save/list/get, loss list, invite create/list/revoke, acceptance create/history. Match existing `/api/*` endpoints and snake_case REST envelopes; `ProcessSheet`, project `losses` and nested loss `analysis` retain canonical camelCase. Production team bootstrap stays server-controlled.

Run request mapping consumes `(sheet: ProcessSheet, analysis: SheetAnalysisResult, projectVersion: number)` and emits the exact `ShiftRunCreateRequest`: `sheet_key`, metadata/hash/full `input_snapshot`, coherent effective good output, forecast raw output only when available, `simulatedVppSec / 60`, money/BZP/marks and diagnostic summary. Apply the compatibility decision below before live integration; do not truncate legitimate fractional finance/NZP facts to satisfy the old INT schema. Typed rejection remains appropriate for values outside the documented technical precision or values genuinely unsupported by DES, while preserving local input.

### Architecture decision within this plan — fractional facts and referential deletion

**Source precedence:** owner-approved template scope overrides template examples in the master spec. For numeric semantics, master §2's `number` model and §4's separation of facts/finance from simulation, frozen domain `number` types and ADR-0004 are the baseline; the accepted engine-foundations plan (2026-11-28, “Принятые границы”, bullet 6) explicitly confirms fractional NZP/output/defect quantities and `depreciationPeriodShifts >= 1`. The passing engine implementation is evidence of that accepted behavior, not a new requirement. Earlier API/DDL INT choices conflict with it. Widening those persistence fields restores compatibility; making all such facts local-only would leave the application incomplete.

**Targeted compatibility correction, approved by the orchestrator before assignment:**

- Backend document DTOs accept finite nonnegative fractional `Nzp.qtyStart/qtyEnd`, manual `Mark.plan/fact` and signed finite `ComputedMark.deviation`; `Finance.depreciationPeriodShifts` accepts finite fractions >= 1. Fractional `ShiftConfig.defectUnits/reworkUnits` remain storable as financial/fact inputs, while the existing discrete DES preflight independently rejects unsupported fractional simulation conditions. Do not weaken staff, batch, safety-event or resource-count integer invariants.
- Persist effective `shift_runs.valid_output` and aggregated `shift_runs.nzp_qty` as `NUMERIC(38,18)` / `Decimal`, preserving nullability and nonnegative/div0 CHECKs. Keep DES `raw_output` integer: it counts physical completions. Twenty integer digits preserve all prior PostgreSQL INT values; eighteen fractional places cover ordinary finite decimal observations without float storage. Validate maximum precision/scale at the API boundary and reject excess precision with field errors before PostgreSQL can round it. This is an explicit storage bound, not rounding of submitted facts. No change to two-decimal money policy.
- Add a new Alembic migration (do not rewrite migration 0001): upgrade `USING value::numeric(38,18)` preserves existing integers. Downgrade first checks every non-null value is integral and within INT range; if not, stop with an actionable error rather than cast/truncate or delete data. Tests cover existing integer rows, 0.25 NZP/1.5 manual output and depreciation, precision rejection, null/zero invariants and safe downgrade refusal after fractional writes.
- Pydantic Decimal responses may be strings; typed frontend DTO readers normalize validated decimal scalars to finite JavaScript numbers at the transport boundary. They must not rely on a generic cast or parse partially numeric strings. Update the exact changed API/domain-contract clauses and numeric field tests under the same backend/architect handoff; no unrelated numeric schema expansion.
- Other pre-existing numeric restrictions, such as INT shift duration/takt/target, are not implicitly widened by this correction. If a demonstrated workflow requires a broader change, enumerate its engine semantics and persistence mapping before assignment.

**Deleting a sheet with 8D:** prevent removal while any current local/persisted `LossCase8D.sheetId` references it. UI explains “Сначала удалите карточки потерь этого листа”; existing independent card-delete API is sufficient. Do not cascade-delete 8D, silently move cards, or invent an atomic cross-resource API. Online deletion becomes available only after those card deletes are acknowledged; offline pending card deletion keeps the sheet in place. Preserve historical immutable runs/acceptance records with their snapshots.

The same rule is enforced in the store and server project PUT: under the project row lock, validate all remaining persisted loss sheet keys against incoming sheets before changing the project version/sheets. `loss_service.create` already takes that parent lock, so project replacement must do likewise to close the create-loss/delete-sheet race. A referential failure returns existing `422 VALIDATION_ERROR`, leaving version and document unchanged; it is not an OCC conflict. Removing the last sheet is disallowed; a removed active sheet selects a surviving sheet, removed comparison baseline becomes null, and remaining `refSheetId` links to the sheet block removal until explicitly removed/repointed.

- [ ] Add boundary tests against backend DTO shapes, including nonempty 8D, invalid replies, unknown output, real zero, fractional fact/NZP round-trip, precision errors, roles and 409.
- [ ] Implement missing transport methods and map only validated analysis to runs. Local draft runs remain owner-scoped when offline. Official acceptance references an uploaded immutable run for the saved project revision; guests get explicitly local preliminary acceptance.
- [ ] Backend agent implements only the approved numeric correction and parent-locked sheet deletion guard, then uses `backend/.venv/bin/{ruff,mypy,pytest}` and a real disposable PostgreSQL database; run migration preservation/guarded downgrade, auth/RBAC/isolation/OCC/run/acceptance suites. Do not substitute SQLite or treat skipped DB tests as passed.
- [ ] Verify real HTTP login→project create/get/edit→loss→run→acceptance, cross-team rejection, refresh and logout; freeze transport contracts before UI integration.

## Task 4 — Design handoff and usable application/editor

**Design owners, sequential:** UX owns `docs/design/ux-flows-and-ia.md`; UI owns `docs/design/design-system.md`; UX independently audits the latter. **Implementation owner:** `frontend-developer`; own `frontend/index.html`, `src/main.tsx`, `src/App.tsx`, `src/app/**`, `src/components/**`, `src/styles/**`, component tests and `frontend/vite.config.ts`. Coordinate package changes with a single designated owner; do not edit backend/engine.

**Interfaces:** inject public `analyzeSheet` into `createClientStores`; use existing bound hooks, `editSheet`, undo/redo, `addSheet`, active sheet/baseline and outbox API. UI drafts may keep incomplete numeric strings locally until a representable domain update; no NaN-to-zero normalization.

- [ ] UX confirms empty/import start, source-stock entry, auth/guest/project flows, editor→KPSC→metrics, errors, 409 and acceptance; UI publishes tokens/layout/component states; independent UX accepts keyboard/mobile/readability before frontend coding.
- [ ] Add component behavior tests, then implement auth/team/join/guest, project picker/create/import/export, Russian top menu, sheet tabs/new sheet, settings, owner-aware sync status and conflict dialog.
- [ ] Implement SVG/canvas graph editor with node/group/step palette, select/move/multi-select/connect/delete/copy/paste, grid/zoom/fit, undo/redo, groups/steps view, context inspector, locking and validator issue→entity focus. A ref node navigates to its sheet and remains outside DES. KPSC is another view of the same graph, with VA/NVA legend and stock values.
- [ ] Preserve manual invalid input and provide field-linked errors. Show absent stock as unavailable forecast with an action to edit the source, never fabricate a starting quantity. Read-only checker cannot mutate persisted domain state; its zero-demo is local presentation state.
- [ ] `npm run build`, typecheck and component tests pass; real guest create→edit→reload/import/export and team CRUD work at 1440×900, 768×1024 and 390×844; UI designer audits actual screenshots.

## Task 5 — Metrics, facts, finance, Lean 8D and optimizer UI

**Owner:** `frontend-developer`, after Task 4 shell and engine gate. **Owned paths:** `frontend/src/components/metrics/**`, `components/optimizer/**`, `components/losses/**`, related app hooks and component tests. Any shell integration touches remain with the same frontend owner.

**Interfaces:** consume `SheetAnalysisResult` only; no duplicate engine formulas. Use `OptimizationProposal` for before/after/delta and `applyOptimizationProposal`→store `addSheet`→set baseline. Use loss DTO/store CRUD independent of project PUT.

- [ ] Add tests for seconds gate, null vs zero, manual end-mark completeness, fasteners exclusion, finite supply errors, read-only demo and 8D field carry-through.
- [ ] Implement unified metrics header/sheet selector; summary with five BZP blocks, safety editor, four KPIs, resource Yamazumi and spotlight return, finance breakdown/period disclosures and sheet comparison. Hide takt line before confirmation and unavailable values behind `Не задано`/diagnostics.
- [ ] Implement plan/fact chart and editable control marks, stock/NZP table and fastener rows, finance/safety/personnel/shift settings. Show scenario forecast separately from manual facts.
- [ ] Implement 7-loss observation→5 whys/6M→8D without retyping, save/update/delete and origin navigation. Optimizer shows changes/warnings/confirmation; apply creates a new sheet with independent undo and baseline comparison.
- [ ] Implement local preliminary acceptance and online audited acceptance with saved-revision/run prerequisites; surface unmet requirements. Add print CSS and functional JSON/PDF exports.
- [ ] Component tests, typecheck/build and actual complete user scenarios pass; UX and UI review current desktop/mobile output, then repeat checks after fixes.

## Task 6 — Reproducible single-origin startup and PWA

**Owner:** `devops-engineer`: `docker-compose.yml`, `.env.example`, Dockerfiles, nginx, `.dockerignore`, operational scripts/docs. **Frontend owner:** PWA Vite config, `frontend/public/**` icons and service-worker registration. Coordinate one writer per path; never cache `/api/*` or auth tokens in service worker.

- [ ] Configure same-origin `/api` proxy for development and production, app manifest/icons and static shell precache with bounded chunk sizes. Do not replace API failures with cached successful responses.
- [ ] Ensure demo seed password configuration is explicit and does not affect production; healthchecks reflect DB readiness. Startup must run migrations/seed idempotently using the existing backend implementation.
- [ ] `docker compose --env-file .env.example config` and a fresh `up --build` succeed on PostgreSQL 17; `/`, `/api/health/ready`, `/api/docs` and assets work at one URL; restart retains projects without duplicate seed.
- [ ] Browser reload while offline restores the app and owner-scoped work; editing and local 8D/analysis still work. On reconnect sync either succeeds or opens 409 resolution, without data loss. Service-worker update has a recoverable flow preserving drafts.

## Task 7 — Independent integrated acceptance and release report

**Owners:** QA adds `frontend/playwright.config.ts`, `frontend/e2e/**` and necessary isolated fixtures; Code Reviewer is read-only; implementers repair their own paths. Orchestrator owns final `README.md`, `docs/PROGRESS.md` and this plan's statuses after actual evidence.

- [ ] Run a spec traceability matrix T1–T24 using synthetic full-input graphs where the approved scope defers industry templates. Do not claim production reference outputs or deferred template checks were met.
- [ ] Playwright covers guest+team, editor/KPSC, chart/manual/NZP/finance, 8D→new-sheet comparison, save/reload, zero-demo, unit gate, 409, owner isolation, offline PWA/reconnect, Russian labels and accessible mobile/keyboard navigation.
- [ ] Fresh full frontend unit/property/component suites, backend lint/type/integration suites against real PostgreSQL17, production build, Playwright and Docker smoke pass after the final fix. Skips, environment limits and unexecuted scenarios remain explicit blockers to the corresponding release claim.
- [ ] Reviewer independently checks integration contracts, data isolation, XSS/import boundary, engine purity/unknowns, optimization safety and critical financial arithmetic. After two failed repair iterations revisit the design with senior/architect instead of repeating blindly.
- [ ] Verify actual diff/files and final command output; update README/PROGRESS with exact launch instructions, results and remaining provisional methodology. Report a fully working application only when startup and user workflows pass; distinguish that from unconfirmed industrial accuracy and deferred templates.

## First implementation handoff

Start Task 1 with `senior-developer` and Task 2 with one client owner; concurrently let UX/UI complete the sequential design handoff and DevOps/backend establish real PostgreSQL17 verification. No source contract rewrite is required to start these tasks. Before widening parallel work, the orchestrator records owners and freezes shared entry points.
