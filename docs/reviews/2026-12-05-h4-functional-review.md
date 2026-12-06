# H4 functional integration review

Date2026-12-05. Independent code-reviewer verdict **CHANGES_REQUESTED** on the first H4 freeze. This is a bounded functional review, not approval of the UI/UX redesign or product release. Root records the actual reviewer evidence; source is being corrected by its sole frontend writer.

## Findings

| ID | Severity | Source at reviewed freeze | Reproduction | Required correction | Status |
|---|---|---|---|---|---|
| H4-F01 | Major | EditorView.tsx50–51,61 / Canvas.tsx50–55 | No-H sheet with persisted steps view loses step nodes because Canvas always receives hierarchyFocus | Explicit local flat mode, omit H-focus in flat rendering, preserve legacy viewLevel and no-write H navigation | Independent reprobe PASS; final redesign regression still required |
| H4-F02 | Major | useHierarchyNavigation.ts31,50 | popstate/history without pfHierarchy retains nested focus or substitutes last session cache | Legacy browser entry explicitly restores its root/flat presentation; distinguish exact entry from session cache | Independent reprobe PASS; see additional F05 |
| H4-F03 | Major | useHierarchyNavigation.ts45–49 | remount restore(initial,false) clears saved selection | Restore surviving selected IDs; treat spotlight explicitly | Independent reprobe PASS; hidden dirty Inspector remains explicitly opened |
| H4-F04 | Minor | useHierarchyNavigation.ts51–54 | Separate Open without prior Select followed by Up restores empty selection | Record opened block/trigger for parent return and restore context | Independent reprobe PASS |
| H4-F05 | Major | Second freeze useHierarchyNavigation.ts37,54–58,78; App.tsx106 | Open process p, select RM a, leave for Metrics, perform actual history.back(): level returns but a is no longer selected | Persist current presentation to its current history entry before route leave or on guarded presentation updates; retain exact-entry priority for traversal | CLOSED, independent F05 APPROVED;5+53+3 PASS |
| H4-F06 | Minor | F05 freeze useHierarchyNavigation.ts80–82;70–74 | Accepted entry targets removed gone with ancestors p,gone: focus correctly recovers to p but explanation is empty | Announce recoverHierarchyFocus.recovered in restore before storing effective focus; keep no-write restoration | CLOSED, root reran original independent probe1/1PASS exit0 after A fix |

Reviewer ran **46/46 PASS,7files,maxWorkers1** on existing adapter/dialog/UI/physical/Q0/reload suites and **4/4 FAILED** independent functional probes. No project edits. Probe and config: `/tmp/pf-h4-review-qoykmcu0/{functional-probe.test.tsx,vitest.config.ts}`. These failures explain coverage missing from the passing full suite.

Four earlier adapter issues (direction owner, effective projection focus, empty/missing/mixed targets, exact unordered unique consent) were present as fixes and passed relevant regressions.

Root independently ran the frozen full frontend **1288/1288,83files,50.78s,exit0** and production build exit0/PWA12entries623.11KiB before these corrections. Logs `/tmp/pf-redesign-baseline-{test,build}.log`. These are baseline gates, not proof the four uncovered scenarios work.

## Next gate

Writer must retain RED→GREEN regressions, repeat targeted history/flat/durable checks and types, then freeze. Root and reviewer rerun the independent probes/affected checks. The active app-wide UI/UX redesign preserves these functional requirements and requires another final QA/review after implementation.

## Second functional freeze evidence

Root inspected author logs: editor/App **194/194,28files PASS** (`/tmp/pf-h4-review-fixes-final-target.log`) and all three TS targets exit0 (`/tmp/pf-h4-review-fixes-final-types.log`). Independent reviewer reran original probes **4/4 PASS** (`/tmp/pf-h4-independent-reprobe.log`) and affected history/spotlight/reload suites **23/23,5files PASS** (`/tmp/pf-h4-independent-fixes-target.log`). Additional actual Back probe **1/1 FAIL** (`/tmp/pf-h4-independent-priority.log`), source `/tmp/pf-h4-review-qoykmcu0/history-priority-probe.test.tsx`. Verdict remains CHANGES_REQUESTED until F05 is fixed and independently checked. Passing old tests is insufficient.

## F05 accepted functional freeze

Author editor/App **204/204,29files PASS**, all3types reported exit0; root inspected logs `/tmp/pf-h4-entry-sync-{target,final-types}.log` and actual App/history helper/restore code. App owns guarded current-entry checkpoints using captured scope/index/hash and live owner/generation/context. It flushes after guard acceptance before own navigation; controlled restoration suppresses stale publication, raw hook popstate is disabled when App arbitrates accepted entries, spotlight is excluded.

Independent reviewer verdict **APPROVED for F05 functional scope**, no Blocker/Major: original/actualBack probes **5/5 PASS**, affected7files **53/53 PASS**, new actual same-hash Back/Forward/scale/metadata/no-write/spotlight/late-callback probes **3/3 PASS**. Root read these counts in `/tmp/pf-h4-f05-independent-{probes,target,entry}.log`. Full frontend/build/types are not claimed by this bounded review. Remaining F06 explanation is independently RED (`/tmp/pf-h4-f05-independent-fallback.log`), assigned to writer A before final acceptance. App-wide redesigned frontend still requires its own final QA/reviews.

F06 follow-up: new A `redesign_shell` retained the recovery result and announces fallback in restore. Author NumericField/navigation29tests/2files PASS (`/tmp/pf-A-functional-green.log`). Root inspected code and reran the original independent `/tmp/.../f05-fallback-probe.test.tsx` using its existing config, maxWorkers1: **1/1 PASS,exit0**, `/tmp/pf-root-f06-probe.log`. F01–F06 are closed at this functional baseline; the upcoming App/editor redesign still requires fresh integration/browser/review evidence.
