# Keep web current with Pond

`main` mirrors Pond upstream. `web` carries Circé's browser transport, branding,
device connection and network adaptations. Updating `main` does not update `web`
or the running host.

`dev` mirrors the validated Circé integration on `web`. It must include the full
merged history, including the browser features and local fixes. It is no longer
the old Pond 1.6.3 snapshot.

## Sync an updated main

Start with a clean working tree on Node 24 and pnpm 12.29.0:

```sh
git fetch origin --prune
git switch web
git pull --ff-only origin web
git log --oneline web..origin/main
git merge --no-ff --no-commit origin/main
```

Upstream's source keeps the name "Pond". Circé's builds swap in "Circé" for
interface text through `circeBrand` in `packages/schema/src/circe-brand.ts`, so a
sync has no renamed text to merge. If new upstream code uses the bare value
`"Pond"` as a label, add its module to `LABEL_MODULES` there; if it uses the word
in a path the rules don't recognise, add the pattern to the kept list and a case
to `circe-brand.test.ts` under `apps/desktop/src/shared`.

Our artwork differs from Pond's in every file, so `apps/.gitattributes` and
`packages/.gitattributes` tell a merge to keep ours. Git reads what "ours" means from
each clone's own settings. Run this once per clone; its worktrees share it:

```sh
git config merge.ours.driver true
```

Without it, a merge stops on each picture both sides changed. New Pond artwork still
arrives either way.

Resolve conflicts while retaining both upstream behavior and Circé's browser
adapters. Review new query names in `src/shared/web-capabilities.ts` under
`apps/desktop`: native paths and OS controls remain host-only. Check new events
against the browser adapter, and keep desktop-only controls out of visiting
browsers. Run the documented verification before committing:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm --filter @pond/desktop build:web
pnpm --filter @pond/extension build:circe
pnpm e2e:coverage
pnpm e2e
git diff --check
git commit -m "chore(circe): merge main into web"
git push origin web
```

Use the shared host for finite HTTP/browser smoke checks from the
[runbook](runbook.md#verification). Only its designated runtime owner may restart
it to load the rebuilt bundles. Keep the existing sandbox, origin configuration
and Tailscale gateway; a source update does not require certificate or DNS setup
again.

For every new feature or bug fix in the upstream diff, add a regression scenario
and review the query/route inventory as described in the [E2E guide](e2e.md).
The inventory test flags new capabilities; behavior changes to an existing
capability still require review. Keep untested parity gaps explicit.

## Keep dev in sync

After the `web` merge passes verification, fast-forward `dev` to the same commit:

```sh
git switch dev
git pull --ff-only origin dev
git merge --ff-only web
git push origin web dev
git switch web
```

This preserves all commits. If `dev` gains independent work and cannot
fast-forward, merge that work into `web`, validate the combined result, then
fast-forward `dev`. Do not reset or force-push a branch to hide divergence.

## Automate the repetitive work

The recommended next step is a bot-maintained sync PR targeting `web`. It would
merge the latest `origin/main` into a dedicated sync branch, run `pnpm check`,
the builds and `pnpm e2e`, and update the same PR when `main` advances.
Conflicts and new browser capabilities still require review. After merging, the
runtime owner rebuilds and activates the host separately.

This automation is not enabled. The repository's default branch is currently
`main`, and a workflow committed only to `web` does not receive pushes to `main`.
Choose an automation entrypoint before installing it: a small workflow on
`main`, or a scheduled/manual workflow after making `web` the default branch.
Keeping `main` an exact upstream mirror favors the second option.

GitHub Actions must be allowed to create PRs. When a workflow uses
`GITHUB_TOKEN` to create or update a PR, its checks require a user's approval;
a GitHub App token can start those checks automatically. See GitHub's
[workflow trigger documentation](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
and [repository permissions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository).
