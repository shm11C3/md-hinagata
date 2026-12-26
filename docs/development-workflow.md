# md-hinagata Development Workflow

> Target: AI coding agents and maintainers  
> Related documents: `AGENTS.md`, `docs/requirements.ja.md`, `docs/design.ja.md`, `docs/testing.md`

This document describes day-to-day development workflow, branch rules, pull request boundaries, and review handling for md-hinagata.

## 1. Core Principles

- Keep branch and PR scope narrow. A PR should have one reviewable purpose.
- Branch from `origin/main` for independent work.
- Continue on an existing branch only when the change belongs to that PR.
- Split unrelated bugs, cleanups, or follow-up work into a separate branch and PR.
- Prefer repository-defined scripts over ad hoc commands.
- Verify the current checkout before relying on files or scripts. Open PR branches may contain setup that is not yet on `main`.
- Do not commit generated artifacts unless the repository intentionally tracks them.

## 2. Branch Naming

Use lowercase, hyphen-separated branch names.

```txt
feat/issue-{number}-{short-slug}
fix/{short-slug}
docs/{short-slug}
chore/{short-slug}
```

Examples:

```txt
feat/issue-46-vscode-dev-host-setup
fix/preview-keeps-active-markdown
docs/update-agent-workflow
chore/update-tooling
```

AI coding agents must use branch names that describe the work itself. Do not
prefix branches with the agent or tool name, such as `codex/`, unless the
maintainer explicitly asks for that convention.

## 3. PR Scope Rules

Group changes in one PR only when they share the same purpose and should be reviewed together.

Good grouping:

- Implementation, focused tests, and documentation for one behavior.
- A debug launch configuration and README instructions for that launch flow.
- A bug fix and regression test for the same bug.

Do not group:

- Debug setup and an unrelated runtime bug fix.
- Tooling changes and product behavior changes.
- Refactors that are not required for the requested implementation.
- Generated build artifacts and source changes, unless the artifact is intentionally tracked.

If an unrelated bug is discovered while working on a PR:

1. Keep the current PR focused.
2. Leave the unrelated fix out of that branch.
3. Create a new branch from `origin/main`.
4. Open a separate PR for the bug fix.
5. Mention merge order only when one PR depends on another.

Avoid stacked PRs unless the maintainer asks for that structure. If a PR is intentionally stacked, state the base branch and dependency clearly in the PR body.

## 4. Commits

Write commit messages in English. Use concise messages with a conventional prefix when it fits:

```txt
feat: add ...
fix: keep ...
docs: update ...
test: cover ...
chore: configure ...
```

Split commits when the maintainer asks for it or when separate commits materially improve review. Do not split tiny tightly-coupled edits just to increase commit count.

## 5. Pull Request Descriptions

Write PR titles and descriptions in English.

Open PRs as ready for review by default. Use draft PRs only when the maintainer
asks for a draft, or when the PR is intentionally incomplete or blocked and that
state is clearly explained in the PR body.

Include:

- Summary of what changed.
- Root cause for bug fixes.
- For bug fixes, whether the new tests fail without the fix.
- User or developer impact.
- Verification commands that were run.
- Manual QA results, or a clear note when manual QA was not run.
- Issue closing keywords only when the PR fully resolves that issue.

## 6. Review Handling

Each PR gets two reviews before it is merged:

- **Codex** reviews a PR when it is opened. Comment `@codex review` to have
  later commits reviewed.
- **Self-review by a separate agent.** The agent did not write the change and
  gets the diff and the issue, not the author's conclusions. Summarize its
  result in the PR, including findings that were not addressed and why.

CodeRabbit does not review automatically. Request it with `@coderabbitai review`
when a change needs another opinion.

GitHub does not require an approval, because the maintainer cannot approve
their own PRs. Merge only when:

- both reviews cover the latest commit, or later commits only address their
  findings or update the generated changelog,
- every review thread is resolved, and
- every check has finished without failure, including checks that are not
  required, such as the E2E smoke test. Checks do not start for the generated
  changelog commit in a release PR. Close and reopen the PR to start them.

When review comments arrive:

- Treat each review comment as input to evaluate, not as an instruction to apply automatically.
- Before making a review fix, check whether the comment is correct, in scope for the PR, and consistent with the requirements, design, testing policy, security defaults, and repository conventions.
- Address actionable comments in the same PR only when they are in scope.
- Reply without code changes when a comment is non-actionable, out of scope, or intentionally not being addressed.
- Split unrelated follow-up work into a new issue or PR instead of expanding the current PR.
- Re-run relevant checks after making review fixes.
- When the same kind of problem is found a second time, prevent it in a separate PR, for example with a lint rule, a type, or a shared function.

## 7. Development Commands

Run commands from the repository root unless a package-specific command is required.

```bash
pnpm run format
pnpm run check
pnpm run lint
pnpm run test
pnpm run build
pnpm run build:release
pnpm run build:wasm
```

Use `pnpm` for TypeScript and workspace-level tasks. Use `cargo` directly for Rust-only investigation or when a root script does not cover the needed check.

`pnpm run lint` fails on warnings from Biome and Clippy, as CI does. Rust lint
levels live in `Cargo.toml` under `[workspace.lints]`, exceptions for tests in
`clippy.toml`, and Biome rules in `biome.jsonc`. If a rule is wrong for one
place, suppress it there and give the reason instead of turning the rule off.

Biome's `noFloatingPromises` does not recognize the `Thenable` type that VS Code
APIs return, so check for unhandled `Thenable` values in review.

Run `pnpm run build:wasm` when the WASM bridge, Rust transform path, preview runtime integration, or example launch path is involved.

Run `pnpm run bench` before and after changes that are justified by measured
extension performance improvements.

Use `pnpm run build:release` for VS Code Marketplace packaging checks. It
minifies the extension bundle and omits source maps; keep `pnpm run build` for
development and E2E builds that benefit from source maps.
