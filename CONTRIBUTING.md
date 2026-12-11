# Contributing

Thanks for helping with Codual Runner.

- **Bugs and ideas:** open an [issue](https://github.com/codual-ai/runner/issues).
- **Pull requests are welcome.** For anything larger than a small fix, open an issue first so we can agree on it.
  Keep each pull request to one thing, add a test for what you change, and run the checks below.
- **Security problems:** don't open an issue. See [SECURITY.md](SECURITY.md).

By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Checks

CI runs these; run them before a pull request. You need Node 22.12 or later and pnpm 10.

```sh
pnpm install
pnpm check
pnpm build
```

`pnpm check` runs `lint`, `typecheck` and `test`, and `pnpm format` fixes formatting. None of these needs Xcode.

One test builds and opens a real iOS app, so it only runs when you name an app's folder. It needs macOS with
Xcode and an iOS simulator runtime:

```sh
CODUAL_RUNNER_E2E_APP=/path/to/MyApp pnpm test
```
