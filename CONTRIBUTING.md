# Contributing to Kumiban

Thanks for helping. This guide covers how we work; [SPEC.md](SPEC.md) covers what we build.

## Before you start

- **Small fixes** (typos, clear bugs, docs): open a pull request directly.
- **Anything bigger** (a feature, a new dependency, a change to the data model, permissions or the agent API): open an issue first and wait for a maintainer to agree on the approach. It saves you time.
- Check [CHANGELOG.md](CHANGELOG.md) and open issues so you don't duplicate work.

## Ground rules

1. **SPEC.md is the source of truth.** Build what it says. If the spec is wrong or silent, propose the spec change in the same PR. Where the spec and prototype are both silent, choose the simplest option and add one line to [DECISIONS.md](DECISIONS.md).
2. **Log every change in CHANGELOG.md**, however small: what changed, where (file / SPEC section), and why if it isn't obvious. Add it under today's date, newest first, in the same commit. A change without a changelog entry is not done.
3. **Security and permissions are server-side.** Every read and write goes through `canSee` / `agentSees` (SPEC §3). Never rely on the UI hiding things. Never render user or agent text as HTML.
4. **Use the design tokens** in `design/tokens.css` (SPEC §10). No hard-coded colours or sizes. Amber means decisions only; accent blue means new/unread.
5. **Accessibility is required:** keyboard access, visible focus, labels, reduced motion, 4.5:1 text contrast.
6. Keep scope to SPEC §1 "In v1".
- Web code: presentation goes in `src/web/ui/` (one file per prototype screen or component), API calls and other wiring in `src/web/integration/`. A `ui/` file gets data only from an integration data module, never from `integration/api.ts` or `fetch` (`test/web-structure.test.ts`; see `docs/web-structure.md`).

## Pull requests

- One topic per PR. Keep it small enough to review.
- Describe what changed and why, link the issue, and add screenshots or a short recording for UI changes (light and dark).
- Run lint, typecheck and tests before you push. New behaviour needs tests (see CLAUDE.md "Testing").
- CI runs `check` (typecheck, web build, unit tests in two shards, licences, secret scan) on every pull request push and
  on `main`; the end-to-end tests run on `main` only. For a pull request they run on your machine: before you open or
  update a PR, run the specs your change touches on the in-memory database, and list them with their results in the PR body (see docs/testing.md "End-to-end tests"):

  ```sh
  npm run build:web
  E2E_DATABASE_URL=memory npx playwright test --workers=1 e2e/<area>.spec.ts
  ```
- Commits: short imperative subject (`Add archive to decisions`), details in the body if needed.
- By contributing you agree that your contribution is licensed under the project's license ([FSL-1.1-MIT](LICENSE.md)). Sign off your commits (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/).

## Working with AI coding agents

Using Claude Code or another agent is fine. [CLAUDE.md](CLAUDE.md) holds the rules agents follow in this repo; you are responsible for reviewing everything an agent writes before you open a PR.

## Prototype and design changes

`prototype/index.html` and `design/` are references, not production code. If you change behaviour or visuals, update the spec and the prototype together so they stay in sync, and log it in the changelog.

## Reporting bugs and ideas

Use the issue templates. For security problems, follow [SECURITY.md](SECURITY.md) instead of opening an issue.
