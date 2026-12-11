---
id: BACK-919
title: Count no copy of a task whose content the main line has since replaced
status: Done
assignee: []
created_date: '2026-12-11T01:12:40Z'
updated_date: '2026-12-11T01:13:03Z'
labels: []
dependencies: []
modified_files:
  - src/core/backlog.ts
  - src/core/task-identity-index.ts
  - src/core/task-loader.ts
  - src/git/operations.ts
  - src/test/main-line-replaced-task-copies.test.ts
  - src/test/shared-branch-task-loader.test.ts
  - src/test/task-identity-index.test.ts
type: bug
ordinal: 498000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Under most_progressed the board shows the copy of a task that is furthest along across active branches. When the main line moves a task backward, for example from Done back to In Progress because its change turned out to be broken, every branch cut before that move still carries the Done copy unchanged, and that copy outranks the main line's In Progress for as long as the branch stays active. A checkout that has not pulled the move shows the same stale Done from its working tree. Neither copy is progress made on a branch: each is content the main line itself held and has since replaced.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A branch copy whose exact content the main line once held and no longer holds does not count, including when the main line replaced it before the active-branch window and when the task was retitled since
- [x] #2 A working copy whose content the main line has replaced is passed over while another copy of the task is left, and keeps that mark across a working-copy refresh until the file is edited
- [x] #3 A copy a branch changed itself counts as before, and content the main line still holds anywhere under the backlog directory, such as a task archived unchanged, is not treated as replaced
- [x] #4 Lifecycle writes still resolve the working copy, and a project with remote_operations: false reads as before
- [x] #5 The main line's task history is read once per main-line tip
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 bun run check:types passes when TypeScript touched
- [x] #2 bun run check . passes when formatting/linting touched
- [x] #3 bun test (or scoped test) passes
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
GitOperations.resolveMainLineTip reads origin/HEAD, else origin/main. GitOperations.listHistoryBlobs reads every blob id the tasks directory held in the main line's history with one git log --raw; BranchTaskLoader removes the blobs the tip still holds under the backlog directory, caches the result by tip, reads it beside the branch trees, and leaves branch copies with a replaced blob out of its entries. Core hashes the working-copy task files with one git hash-object --stdin-paths (GitOperations.hashFiles) and marks a record whose blob is replaced; selectTaskRecord passes over a marked record when another copy is left, and withWorkingCopyCorpus carries the mark while the file revision is unchanged. Skip the main line when remote_operations is false. Tests: the loader with a mocked Git, the identity index, and Core against a real repository with a bare origin.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
A branch that itself edited the task before the main line moved it keeps showing its copy until it merges or goes inactive: its content was never on the main line. The extra cost is one git log over the tasks directory per main-line tip, cached, plus one git hash-object per cross-branch load that has branch records.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Under most_progressed, a copy of a task whose exact content the main line once held and has since replaced no longer counts, on a branch or in a checkout that has not pulled; a copy a branch changed itself counts as before. Verified with bun run check:types, bun run check, and bun test src/test/main-line-replaced-task-copies.test.ts src/test/shared-branch-task-loader.test.ts src/test/task-identity-index.test.ts; the four new tests fail without the change.
<!-- SECTION:FINAL_SUMMARY:END -->
