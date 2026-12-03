# Independent H1B/H3A client migration review — 2026-12-03

**Verdict: APPROVED — migration boundaries only.** No Blocker, Major or Minor defect found in the reviewed frozen frontend diff. This is not approval of H3B durable hierarchy commands, invalid-H readonly UI/recovery, revision-bound snapshots, H4 UI or application release readiness.

## Scope and method

Root authored the implementation. The reviewer read the actual frontend diff and relevant complete boundary code, without modifying source/tests or delegating:

- `src/types/domain.ts`, `src/types/documentVersion.ts`
- `src/storage/indexedDb.ts`
- `src/api/dto.ts`, `src/api/client.ts`
- `src/store/useProjectStore.ts`
- `src/engine/hash.ts`
- new `src/types/documentMigrationV3.test.ts` and `src/storage/__tests__/hierarchyMigration.test.ts`
- changed current-version test envelopes, `src/engine/__tests__/fixtureMigration.ts`, legacy/current hash assertions, numeric baseline/fixture paths and the BufferPlayback future-engine stimulus.

Compared the implementation with accepted ADR-0006 §§5–8 and the prior bounded activation handoff. Reviewed source/context for owner generation, project/loss OCC coalescing, sync acknowledgement/rebase, conflict resolution, template/draft persistence and historical run transport.

## Findings

None in this scope. Approval follows the independent executions below, not the author's reported full-suite/build result.

## Boundary assessment

1. **Pure migration and fail-closed versions.** `documentVersion.ts` allows known root versions 1/2/3, with legacy missing/version1 rules and exact root/sheet agreement for versions 2/3. Future/malformed/mixed envelopes are rejected before cloning; hierarchy under v1/v2 is explicitly rejected rather than laundered by relabelling. `domain.ts:825–850` clones and changes only version labels for v2, clones v3 without applying defaults or repairing H, and confines the original WIP/finance/default normalization to the legacy branch. Invalid numeric draft values, omitted optional fields, dependencies and sync metadata remain unchanged. The domain/hierarchy type cycle is type-only, not a runtime dependency cycle.

2. **Atomic local upgrade.** `indexedDb.ts:64–85` reads projects and outbox within the same readwrite transaction, preflights every selected project before writing upgraded copies, and leaves outbox records/sidecars untouched. `upgradeProjectRecord` checks owner and project-key identity; only the copied document changes. Existing local/server revisions, timestamps, earliest OCC bases, pending/conflict status, operation/idempotency identity and loss generations are preserved. Physical IndexedDB version remains 1. `mutate:91–118` supplies a canonical copied document to callbacks, persists upgrade even on callback no-op, and aborts the upgrade together with a rejected mutation or failed later write. Transactions contain no network await.

3. **API/store consistency and races.** Editable DTO decode, outbound PUT encode and imported POST payloads migrate copies. POST still excludes sync metadata. The repository normalizes raw `openProject` inputs, including the existing pending-operation early-return branch, without using a normal edit to perform migration. Gateway-returned old documents are migrated on loss reads, UPDATE_PROJECT ACK and project conflict reads; server/overwrite/fork cannot combine v2 server sheets with a v3 local project. Owner-generation checks, same-operation identity, local-revision protection, loss reconciliation and guarded ACK rebase remain in place. A clean old project does not gain an outbox operation or cause a migration-only PUT; an existing pending operation keeps its identity/base and can continue through normal sync.

4. **Templates and immutable history.** Old templates are migrated on a returned copy, leaving stored template records unchanged on read; explicit template writes store a canonical copy and retain unsupported-existing-record checks. Existing draft runs remain untouched, and historical run GET decoding has not gained editable migration/current-only version filtering. New run creation retains the existing current-analysis/schema/hash gate. No old snapshot hash, summary or engine metadata is rewritten by these changes.

5. **Calculation/hash compatibility and test integrity.** The explicit calculation projection still omits hierarchy. The default engine context is current2.2; an explicit historical engine context permits verifying the unchanged v2/engine2.1 digest without mutating snapshots. The original numeric baseline digest expectations and JSON fixtures are unchanged. Current-engine regression paths use `currentFixtureSheet` on a migrated copy. Changed literal metadata expectations track current3, while BufferPlayback's deliberately noncurrent engine moved to2.3 so the stale-context test still exercises a mismatch. Source inspection found no removed/softened numeric assertions.

## Independent verification

Executed from `frontend`:

```text
npm test -- src/types/documentMigrationV3.test.ts src/types/documentVersion.test.ts src/storage/__tests__/hierarchyMigration.test.ts src/storage/__tests__/indexedDb.test.ts src/storage/__tests__/indexedDb.regression.test.ts src/store/__tests__/documentVersionBoundaries.test.ts src/store/__tests__/projectSync.regression.test.ts src/store/__tests__/clientLifecycle.regression.test.ts src/api/__tests__/runValidation.test.ts src/api/__tests__/runBufferHistory.test.ts src/engine/__tests__/hash.test.ts src/engine/__tests__/defaultConfigs.test.ts src/features/editor/BufferPlayback.test.tsx --maxWorkers=1
```

**213 passed, 13 files passed, 3.62s, exit 0.** This includes the new migration cases and existing rollback, pending/OCC, owner lifecycle, future-version, historical run and hash/default compatibility regressions.

- `npm run typecheck`: **PASS**, exit 0, all three TS configurations (application, engine and E2E).
- `git diff --check -- frontend`: no whitespace errors.
- Independent Python `hashlib.sha256` over sorted compact JSON confirmed both fixed envelopes: schema2/engine2.1 → unchanged `6a8ab9da…7c27e6a`; schema3/engine2.2 → `82522dda…cc42b5`.
- Read `git diff` for both original synthetic JSON fixtures: **no modifications**.

No full1207 rerun, build, browser, backend command or network action was performed in this review. The author's full-suite/build reports were not substituted for these independent targeted checks.

## Explicit limits and next gate

- Retaining malformed v3 hierarchy on migration is intentional preservation, not permission to edit or persist through it. Invalid-H mutation refusal, explicit readonly recovery/export UI and ordinary-edit protection remain H3B/H4 work.
- Pure H command plans are not yet durable apply. Owner/project/sheet/revision/permission preflight, one-operation undo/outbox integration and full-snapshot revision guards require their own implementation and review.
- Backend empty-default activation is being handled separately by root and was not inspected or approved here. No global DB version/store/layout change is authorized by this report.
- Frontend source/tests remained frozen throughout this review; the only reviewer-authored project file is this report.
