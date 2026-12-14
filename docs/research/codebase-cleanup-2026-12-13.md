# Codebase cleanup — 13 December 2026

This review covered duplication, renderer subscriptions and cache usage, protocol loading,
request handling, dependency health, and the existing verification tools. Changes preserve
the current interface, import/export formats, and storage layout.

## Changes

- Electron event subscriptions now return individual cleanup functions. React effects release
  their listeners when unmounted, including the download hook's listener and timers.
- Toast subscriptions stay registered across state updates instead of being removed and
  registered again for every notification.
- A protocol list reads and resolves the catalogue once per request. Subsequent requests still
  load fresh metadata, and unavailable linked files retain the existing fallback behavior.
- Protocol sorting uses a copy of the query result rather than mutating cached data.
- Add/edit catalogue forms share their dependency-import routine. Registry display names and
  download-URL selection are shared between the renderer and main process. Screenshot URL
  resolution and the renderer's backend address also have one implementation each.
- Disabled debug logging no longer captures and serializes API responses.
- Route errors respect already-started responses. The server error handler logs errors without
  rethrowing them after replying, avoiding an uncaught exception in the main process.
- The audit test rejects incomplete/error reports instead of potentially accepting a registry
  failure as an empty vulnerability list.
- The existing minimatch override now covers vulnerable 11.0.x releases and uses 11.0.11.
  The lockfile also advances the unpinned development copy to 11.0.13.
- The protocol smoke harness waits for enabled controls and settled resize animations. Its
  premature click on Create Protocol was reproduced against an unchanged HEAD build.

## Verification

- TypeScript checks, production build, lint, formatting of changed files, and diff checks pass.
- All 430 tests pass, including 12 added regression cases for IPC disposal, per-request
  catalogue reuse, and route error handling.
- Electron protocol, configuration, and linked-library smoke checks pass with disposable
  profiles and fixture APIs. They do not operate on the user's collection.
- The production-only npm audit reports no vulnerabilities.
- The full npm audit reports 11 affected development/build packages: ten moderate and one high.

## Follow-up outside this cleanup

- **Playtime accounting:** `/api/protocols/:id/playtime` increments player playtime in
  `src/main/server/routes.ts`, while the subsequent `PROTOCOL_EXITED` achievement dispatch
  increments it again in `src/renderer/src/lib/achievements/triggers.ts`. The renderer also
  invalidates the protocol cache before awaiting the playtime write. This merits a dedicated
  accounting fix and regression coverage. It was left unchanged because it affects recorded
  statistics, beyond the requested behavior-preserving cleanup.
  **Follow-up, 14 December:** reproduced with real route handlers, achievement dispatch, and a
  disposable profile: a 60-second session added 120 seconds to the player total. The playtime
  endpoint is now the sole writer, awaits both totals, and reports write failures. The renderer
  waits for persistence before refreshing caches and checking achievements. Six integration
  tests cover single counting, write ordering, failures, repeated achievement evaluation, and
  the real playtime threshold. Historical player totals and unlocked achievements are unchanged.
- **Build dependencies:** the remaining audit findings originate in the packaging toolchain,
  including tar 7 and glob 7. The installed node-gyp still uses tar's streaming extraction API;
  a forced tar 8 override is not a suitable housekeeping change. The glob chain includes older
  asar/rimraf consumers, so a blanket major-version override would also need separate validation.
- Several components and the routes module remain large. Splitting them further should follow
  concrete ownership boundaries and targeted coverage; file size alone does not justify a rewrite.

Advisories checked: [minimatch](https://github.com/advisories/GHSA-3924-r96c-gp9w),
[tar](https://github.com/advisories/GHSA-7c32-79xj-j3jp).
