# Repository instructions

- Run `pnpm check` before you finish. Lint, types and tests enforce the code, UI and copy rules.
- Never start `pnpm dev` or another watch process. The user runs one shared dev runtime.
- Write PR bodies and capture proof as [pull requests](.github/PULL_REQUESTS.md) describes.
- Before you read or change a Figma file, read [Figma](packages/theme/FIGMA.md).

## Circé

- For every upstream sync, follow the [E2E regression checklist](docs/circe/e2e.md). Add scenarios for new features and bug fixes on desktop and web, review the query/route coverage inventory, and keep untested parity gaps explicit.
- Only a chat the user designates as the runtime owner may run or restart the shared runtime. Every other chat uses finite checks: lint, typecheck, test and build.
- The browser transport, the resident enrichment owner and the other Circé-only boundaries are described in [Circé architecture](docs/circe/architecture.md).
