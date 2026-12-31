# Codual Runner: agent instructions

`@codual/runner` builds a mobile app and runs it on a simulator of the calling tool's own: launch with output, read
the screen, tap, swipe, type and take settled screenshots. Codual's developer tools share it, so keep its public API
small.

## Layout

- `src`: the library. `index.ts` is the public API; `create-runner.ts` creates a runner for iOS on `runner.ts`,
  `owner.ts` names what each of the tool's slots owns, `open-device.ts` and `lock.ts` claim a free slot's device,
  `running-app.ts` opens an app in one call, reporting the steps `open-steps.ts` names, `supervisor.ts` and
  `supervisor-process.cjs` stop every process the runner starts, `sign-in.ts` holds the sign-in checks.
- `src/ios`: the iOS Simulator. `simctl.ts` and `simulator-record.ts` own the tool's simulator, `find-app.ts`,
  `pick-scheme.ts` and `build.ts` build the app, `remembered-apps.ts`, `last-build.ts` and `packages.ts` skip
  repeated lookups, builds and package checkouts, `xcuitest-driver.ts` drives the UI-test helper.
- `helper`: the UI-test helper, an Xcode project shipped inside the package and built on the user's machine.
- `tests`: unit tests with fake tools (`tests/helpers`), and one end-to-end test that runs only when asked.

## Rules

- **Readability first.** Clear types, small modules with one job, plain code over clever code. No comments that
  narrate; add one only for a non-obvious why.
- **Small pull requests**, one thing each, under about 500 lines.
- **Never name other companies' products** in code, docs, commits or pull requests.
- Parse anything from outside (files, JSON, tools) with a zod schema; no `any`, no casts on outside data.
- Tools run with `execFile` or `spawn`, never through a shell.
- The runner only uses its own simulator, and every process it starts stops on every exit path.
- Every guarantee has a test that fails without it.
- US spelling.

## Checks

Run `pnpm check` (lint, typecheck, test) before every pull request; CI also runs `pnpm build`.
