# Repository instructions

- Run `pnpm check` before you finish. If you were told to leave the test suite to CI, run `pnpm check:static` and only the tests for what you changed. Lint, types and tests enforce the code, UI and copy rules.
- Never start `pnpm dev` or another watch process. The user runs one shared dev runtime.
- Write PR bodies and capture proof as [pull requests](.github/PULL_REQUESTS.md) describes.
- Before you read or change a Figma file, read [Figma](packages/theme/FIGMA.md).

## Circé

- To sync upstream Pond, follow the [pond-sync skill](.agents/skills/pond-sync/SKILL.md).
- Only a chat the user designates as the runtime owner may run or restart the shared runtime, because every device uses that one host. Every other chat uses finite checks: lint, typecheck, test and build.
- While you work, run the tests for what you changed, once. Run `pnpm check` once at the end, and only the E2E suites you touched (`pnpm e2e --suite=<name>`); the full `pnpm e2e` is for syncs. Don't re-run passing checks unless asked. For a data or Library migration, check as much as you need to.
- Do what was asked. If you notice other work worth doing, list it at the end and leave it alone.
- If another agent or a review bot objects, check the objection against the code and decide yourself.
- Commits and PRs carry no Claude attribution.
- [Circé architecture](docs/circe/architecture.md) describes the browser transport and what must stay on the host. Read it before changing either.
