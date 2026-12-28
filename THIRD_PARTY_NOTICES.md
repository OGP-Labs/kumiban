# Third-party notices

Kumiban's own code and design are licensed under the [Functional Source License, Version 1.1, MIT Future License](LICENSE.md) (FSL-1.1-MIT). The following third-party works are used under their own licenses.

## Server packages (v1)

All permissive; installed from npm, not copied into this repository.

| Package | Use | License |
|---|---|---|
| [hono](https://hono.dev), @hono/node-server | HTTP server | MIT |
| [drizzle-orm](https://orm.drizzle.team), drizzle-kit (dev) | Database queries and migrations | Apache-2.0, MIT |
| [pg](https://node-postgres.com) | Postgres driver | MIT |
| [@node-rs/argon2](https://github.com/napi-rs/node-rs) | Password hashing (argon2id) | MIT |
| [nodemailer](https://nodemailer.com) | Sending email over SMTP | MIT-0 |
| [zod](https://zod.dev) | Input validation | MIT |
| [fractional-indexing](https://github.com/rocicorp/fractional-indexing) | Ordering (`position`) | CC0-1.0 |
| [@aws-sdk/client-s3, s3-request-presigner](https://github.com/aws/aws-sdk-js-v3) | Attachment storage on S3-compatible services | Apache-2.0 |
| [sharp](https://sharp.pixelplumbing.com) | Image thumbnails for attachments | Apache-2.0; its prebuilt libvips binaries (`@img/sharp-libvips-*`) are LGPL-3.0-or-later, used unmodified as separate dynamically linked libraries |
| [stripe](https://github.com/stripe/stripe-node) 23.x | Billing with `BILLING_ENABLED=true` only: Checkout, Customer Portal, subscriptions, webhook signatures | MIT |
| [inngest](https://github.com/inngest/inngest-js) 4.x | Background jobs with `JOBS_DRIVER=inngest` only (loaded lazily; never by the worker or inline driver) | Apache-2.0 |
| [web-push](https://github.com/web-push-libs/web-push) 4.x, @types/web-push (dev) | Push notifications (1.25.0): VAPID signing and Web Push encryption, only when the VAPID keys are set. Its dependencies (jws, asn1.js, http_ece, https-proxy-agent) are MIT | MPL-2.0, used unmodified as an npm dependency (no files copied or changed); @types/web-push MIT |
| [@electric-sql/pglite](https://pglite.dev) (dev) | In-memory Postgres for tests | Apache-2.0 |
| typescript (dev) | Type checking | Apache-2.0 |

## Optional services, not shipped

| Service | Use | License |
|---|---|---|
| [Inngest server](https://github.com/inngest/inngest) (`inngest/inngest` image) | Optional runner for background jobs (`docker-compose.selfhost.yml` profile `inngest`, off by default). Kumiban contains none of its code; a self-hoster opts in by running Inngest's own image, and the default worker needs nothing from it | SSPL-1.0 with a delayed Apache-2.0 grant (DOSP) |

## Web packages (v1)

| Package | Use | License |
|---|---|---|
| [react](https://react.dev), react-dom | Web app UI | MIT |
| [react-router](https://reactrouter.com) | Web app routes | MIT |
| [@dnd-kit/core, sortable, utilities](https://dndkit.com) | Drag and drop on the board, sidebar and checklists | MIT |
| [markdown-it](https://github.com/markdown-it/markdown-it) | Card descriptions (Markdown, raw HTML escaped) | MIT |
| [vite](https://vite.dev), @vitejs/plugin-react (dev) | Web build and dev server | MIT |
| [@playwright/test](https://playwright.dev) (dev) | End-to-end tests (`npm run test:e2e`); Chromium is downloaded in CI only, never shipped | Apache-2.0 |
| caniuse-lite (dev, via the build) | Browser-support data | CC-BY-4.0 |
| [@fontsource](https://fontsource.org) inter, jetbrains-mono, plus-jakarta-sans | Self-hosted font files | OFL-1.1 (fonts), MIT (packaging) |

## Fonts

Loaded from Google Fonts in the prototype only. The v1 app and the landing page it serves use self-hosted copies from the `@fontsource` packages, which carry the OFL license files.

| Font | Use | License |
|---|---|---|
| [Inter](https://github.com/rsms/inter) | UI and body text | SIL Open Font License 1.1 |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | Card IDs, code | SIL Open Font License 1.1 |
| [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) | Headings in the Warm theme | SIL Open Font License 1.1 |

## Icons

Most icons in the prototype are simple line icons drawn for Kumiban. Some are adapted from [Lucide](https://lucide.dev) (for example the decision "split" icon). Lucide is licensed under the ISC License:

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any purpose with or without
fee is hereby granted, provided that the above copyright notice and this permission notice appear
in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE
OF THIS SOFTWARE.
```

If the app uses the `lucide` package directly, this notice covers it.

## Names of other products

Product names such as Claude, Claude Code, ChatGPT, Codex, Cursor, VS Code, GitHub Copilot, Gemini CLI, GitHub, Trello, Figma, Notion, Linear, Google Docs, Slack and Stripe are trademarks of their owners. They are used only to describe compatibility. Agent clients appear as text and letter tiles. Card links to GitHub, Trello and Figma show small single-colour outline glyphs (some adapted from Feather/Lucide) so people can recognise the link type; replace them with each company's official mark only if its brand guidelines allow it.

## Demo data

People, companies and content in the prototype's demo data (Northwind Labs, Acme Consulting, Ana Ruiz, Marek Novak, and so on) are fictional.
