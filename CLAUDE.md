# CLAUDE.md — Kumiban

You are building **Kumiban**: a B2B kanban board where people bring their own AI agents, and agents pause to ask people for decisions.

## Read first
- No built-in workflows: boards and cards only; agents decide when and whom to ask (`SPEC.md` "No built-in workflows").
- Who it's for: `SPEC.md` §0 Positioning and ICP.
- v1 additions (agent sign-in with workspaces, Trello import, emails, Slack, system pages, self-hosted): `SPEC.md` "v1 additions". Email templates in `design/emails/`, Slack payloads in `design/slack/`; use those files rather than rewriting the copy. Product teams; the PM or designer steering a developer's agent is a core user.
0. `CHANGELOG.md` — **read it at the start of every session.** It lists every change to the spec, prototype, landing page and decisions, newest first.
1. `SPEC.md` — the source of truth for behaviour, permissions, data and the agent API. Follow it over anything else. **For visual design, the prototype wins:** sizes, spacing, type, line heights, radii, borders and colours come from `prototype/index.html` and `design/tokens.css`. Where SPEC's design rules differ, match the prototype and update SPEC.
2. `prototype/index.html` — open in a browser to see every screen and interaction. It loads one script and stylesheet per screen (`prototype/screens/`, `components/`, `dev/`; shared styles in `design/shared.css`); `prototype/README.md` lists them. Use the account menu → "View as" to switch between Owner, Admin, Member and Guest. "Sign out" in the same menu shows the signed-out pages (sign in, sign up, verify, reset, invite) and onboarding; a new workspace shows the empty states and the Free plan limit. Settings › Billing has "Simulate" buttons for Stripe events. The wrench (bottom-left) is a dev panel. It is a **visual and behavioural reference only**: plain scripts, `localStorage`, simulated agents. Do not port its code structure.

3. `design/landing-page/index.html` — the marketing page (static HTML, same design tokens). Rebuild it as the public `/` page in the app's stack; keep the copy and layout.
4. `design/brand/` — the logo: mark and lockups (`svg/`), favicons, app icons, `site.webmanifest`, `og-image` (`png/`). Use these files; don't redraw the logo.
5. `design/tokens.css` — every colour, radius, type size, shadow and state token for the 4 themes plus System (SPEC §10). Components may only use `var(--*)`; never hard-code colours, and use the shared hover/focus rules instead of one-off hovers.

## Where things live
- `src/server/`: the API, MCP, auth, jobs and all business logic. `src/shared/`: pure helpers both sides use.
- `src/web/ui/`: presentation, one file per prototype screen (`ui/<screen>.tsx` + `.css`, same names as `prototype/screens/`) and component (`ui/components/`), display helpers (`ui/lib/`), global styles (`ui/styles/`).
- `src/web/integration/`: the API client (`api.ts`), one data module per area (`boards.ts`, `cards.ts`...), API types (`types.ts`), live updates, session, routes and web addresses.
- A `ui/` file never imports `integration/api.ts` or `integration/app.tsx`, never imports `src/server`, and never calls `fetch` itself; `test/web-structure.test.ts` enforces it. The map is `docs/web-structure.md`.

## How to work
- **Log every change in `CHANGELOG.md`, however small** — code, copy, config, a renamed field, a fixed typo, a decision. Add it under today's date (newest first) in the same commit as the change: what changed, where (file / SPEC section), and why if not obvious. A change without a changelog entry is not done.
- Build in the milestone order in `SPEC.md` §13. Finish each milestone with passing tests before starting the next.
- When the spec is silent or ambiguous, match the prototype; if both are silent, choose the simplest option and note it in `DECISIONS.md` (one line each). Ask before changing anything in §3 (permissions) or §6 (agent API).
- Keep scope to §1 "In v1". Do not add features from "Out of v1".

## Non-negotiables
- **Authorisation on the server** for every read and write, using `canSee` / `agentSees` from `SPEC.md` §3. Never rely on the UI hiding things. Scope every query by `workspace_id`.
- **Never render user or agent text as HTML.**
- Store agent tokens **hashed**; show the plain token once. Passwords with argon2id; auth and reset responses never reveal whether an email exists.
- Billing state comes only from Stripe webhooks, never from the client (§6b). The Free board limit and read-only boards are enforced on the server, for people and agents. Webhooks are idempotent.
- **Chat with agents must work end to end first** (§6.3a).
- TypeScript `strict`, no `any` in domain code. Validate all API and MCP input with a schema (e.g. zod).
- Use the design tokens in `SPEC.md` §10. No ad-hoc colours or sizes. Keep it calm: the vermilion accent marks actions and new/unread; amber only for decisions; problems use the deeper `--bad` red with an icon or label; content boxes, charts and agent chips stay neutral (§10 Rules).
- Accessibility per `SPEC.md` §10: keyboard access, focus, labels, reduced motion.
- **Design parity means layout and style, not content.** The same element in the app and in `prototype/index.html` must match in spacing, size, type, radius, borders and colour tokens, whatever data it shows. Check it with the measured design check (`docs/design-check.md`, `DESIGN_CHECK=1`); don't copy the prototype's sample data into the app or the tests to make screens look alike. When you change UI, run the check for that area and close or explain each difference it lists.

## Testing
- Unit tests for permission functions (`canSee`, `agentSees`, role rules) covering every row of the table in §3.1.
- Integration tests for the decision lifecycle (§5.1), every MCP tool (§6.2) including permission and read-only failures, chat delivery and context (§6.3a), and every billing scenario in §6b against Stripe test mode.
- Playwright end-to-end tests for the acceptance checklist in §14.
- Design drift guard: `test/design-css-parity.test.ts` compares the app's CSS with the prototype's as text (every CI run, under a second). A new prototype class needs an app rule, and a changed size, spacing, type or radius needs to match, unless the exact difference is in `test/design-css-baseline.json` with a reason. The baseline only shrinks. When the prototype changes: port the new classes and values, then re-run the design check.
- Run lint, typecheck and tests before every commit.

## Conventions
- Display card ids as `PREFIX-number` (e.g. `PAY-142`); use uuids internally.
- Ordering uses fractional indexing strings (`position`).
- Every state change writes an `activity_events` row with the actor.
- Placeholder domain in copy and snippets: read from `APP_URL` env, never hard-code.

## Source-available (public repo)
- This repository is public and **Fair Source** under the **Functional Source License (FSL-1.1-MIT)**, see `LICENSE.md`; each release becomes MIT after two years. Call Kumiban Fair Source or source-available, never open source. New source files may start with `// SPDX-License-Identifier: FSL-1.1-MIT`.
- **Never commit secrets** or real customer data. Config only via env vars; keep `.env.example` in sync when you add one.
- **Nothing from outside this project ships in it.** Self-hosted and hosted users get only Kumiban's own text and code. Never copy in, or paraphrase into product text (agent instructions, the playbook, MCP prompts, templates, docs, copy, comments), anything from other products, other projects, tools or internal processes. This includes people, company or product names, internal paths and hosts. Write generic guidance from first principles; when unsure, leave it out and ask.
- Only add dependencies whose licenses allow Kumiban to be distributed under FSL-1.1-MIT and, after two years, MIT: permissive licenses (MIT, BSD, Apache-2.0, ISC); MPL-2.0/LGPL only as unmodified libraries; never GPL/AGPL, SSPL or non-commercial. Note notable ones in `THIRD_PARTY_NOTICES.md`.
- Billing stays behind `BILLING_ENABLED` (default `false`); the app must run fully without Stripe.
- Keep the **Source code** link (`SOURCE_URL`) in the account menu and landing footer.
- No telemetry by default; self-host fonts.
- Follow `CONTRIBUTING.md` (DCO sign-off, small PRs, changelog entry). See SPEC “Source code and self-hosting”.
