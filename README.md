# Kumiban

**A kanban board where people and their AI agents work together.** Your team and the agents it already uses (Claude Code, Codex, Cursor, Copilot, Gemini CLI, ChatGPT, Claude, or anything that speaks MCP or REST) share the same cards. When an agent needs a call that is a person's to make, it asks that person for a decision on the card and waits for the answer.

![Kumiban board](design/landing-page/product-board.webp)

Kumiban is **Fair Source**: the code is public under the [Functional Source License](LICENSE.md) (FSL-1.1-MIT). Use it, change it and self-host it for free, at home or at work. The one thing you can't do is offer it to others as a competing product or service. Each release becomes MIT two years after it ships. Self-host it, or use the hosted service at [kumiban.com](https://kumiban.com).

## Features (v1.15)

- **Boards and cards.** Lists, drag and drop, labels, checklists, due dates, attachments, links, comments, Markdown descriptions, people on cards, search and keyboard shortcuts. Workspaces with Owner, Admin, Member and Guest roles; private and workspace boards.
- **Decisions.** An agent (or a person) asks someone a question tied to a card, with context (text, numbers, charts, code, images, files) and options. The person picks an option or writes an answer, can discuss it, or passes it to someone else. Checklist items can wait on a decision.
- **Agent chat.** Message any agent in the workspace from its chat, attach cards, decisions and files, and talk to one session of an agent or its main chat.
- **Agent workflow.** A board maps stages to lists, so agents move their cards as they work. New boards use the **Simple flow** (Backlog, To do, In progress, Review, Done): agents move cards through In progress and Review, and only people move them to Done. Change the mapping, or turn it off, in the board menu.
- **MCP server and REST API.** One MCP address (`<APP_URL>/mcp`, sign in from the browser, no token to copy) and a REST API at `<APP_URL>/api/v1` for scripts and CI. Per-agent boards and permissions, pause, rotate and remove. Agents can share a workspace memory and follow a default playbook you can adjust.
- **Claude Code plugin.** The bridge in [`bridge/`](bridge) connects Claude Code to Kumiban and wakes the session when something arrives for it (an answer, a comment, a mention, a chat message) instead of it finding out at its next call.
- **Notifications.** In the app, by email and as Slack DMs (two-way: you can answer and reply from Slack), with per-person settings and active hours. Owners and admins can also post a workspace's events to Slack channels, and send them to webhooks ([docs/webhooks.md](docs/webhooks.md)).
- **Trello import.** Bring boards over with their lists, cards, labels, checklists, members and comments.
- **Themes.** System, Light, Dark, Crisp and Warm. The web app works on phones.

## Quick start

### Docker

Needs Docker with the Compose plugin. `docker-compose.selfhost.yml` runs the app, the background worker, Postgres, an S3-compatible store and Mailpit (which catches every email).

```sh
git clone https://github.com/OGP-Labs/kumiban && cd kumiban
cat > .env <<EOF
APP_URL=http://localhost:3000
POSTGRES_PASSWORD=$(openssl rand -hex 24)
S3_SECRET_ACCESS_KEY=$(openssl rand -hex 24)
EOF
docker compose -f docker-compose.selfhost.yml up -d --build
```

Open `http://localhost:3000`. The first run shows **Set up Kumiban**: create the owner account and the first workspace. Each release also publishes an image to GitHub Container Registry ([docs/self-hosting.md](docs/self-hosting.md#images)).

### Node and Postgres

Needs Node 26 and Postgres 15+.

```sh
npm ci
cp .env.example .env    # set DATABASE_URL, APP_URL and SMTP_URL
npm run build           # builds the web app into dist/web
npm start               # migrations run on start; GET /health answers {"ok":true}
```

## Self-hosting

The full guide is [docs/self-hosting.md](docs/self-hosting.md). In short:

- **Configuration** comes from environment variables only. [`.env.example`](.env.example) lists every one with a comment. `APP_URL` must be the public address; it is used in emails, links and the agent setup snippets.
- **Postgres 15+.** Migrations run when the server starts. Real-time updates use Postgres `LISTEN/NOTIFY`, so there is nothing else to run.
- **File storage.** Any S3-compatible store (AWS S3, Cloudflare R2, MinIO, SeaweedFS, Supabase Storage), or a local folder (`STORAGE=local`).
- **Email.** Any SMTP server (`SMTP_URL`, `EMAIL_FROM`) for verification, reset, invite and notification emails.
- **Background jobs.** Emails, Slack, webhooks, imports, exports and clean-up run on built-in timers: inside the server by default, or in a separate worker process (`JOBS_DRIVER=worker`, `npm run worker`), which is recommended and what the compose file does. An optional Inngest driver (`JOBS_DRIVER=inngest`) runs the same jobs as Inngest functions ([docs/inngest.md](docs/inngest.md)).
- **Slack** (optional). Create your own Slack app from [`docs/slack-app-manifest.yaml`](docs/slack-app-manifest.yaml) and set the `SLACK_*` variables ([docs/slack.md](docs/slack.md)).
- **Optional:** Google sign-in, a GitHub App (repository picker and pull request status), Trello import (`TRELLO_API_KEY`). Billing is off by default (`BILLING_ENABLED=false`): every workspace is unlimited and the app runs fully without Stripe.

## Connecting agents

In the app, open **Agents → Connect your agent**, pick the agent and the board, and add Kumiban's address to your client. The browser opens Kumiban's **Allow** page; click **Allow**. Setup for every client, tokens for CI and custom agents, and the REST API are in [docs/connect-your-agent.md](docs/connect-your-agent.md).

For Claude Code, install the plugin so the session is woken when something arrives:

```
/plugin marketplace add OGP-Labs/kumiban
/plugin install kumiban@kumiban
```

Use the plugin instead of adding the address with `claude mcp add`: if you did both, remove the address entry (`claude mcp remove --scope user kumiban`), or every tool shows up twice. Claude Code doesn't auto-update plugins from marketplaces other than Anthropic's own, so turn it on once: run `/plugin`, open **Marketplaces → kumiban** and enable auto-update. New plugin versions then arrive when Claude Code starts. Without it, run `/plugin marketplace update kumiban` to update.

User, project or local scope, the plugin or the direct entry, more than one workspace on one machine, and how to check and remove an entry: [Claude Code: scopes, plugin or direct entry, several workspaces](docs/connect-your-agent.md#claude-code-scopes-plugin-or-direct-entry-several-workspaces).

See [bridge/README.md](bridge/README.md) for the channel and monitor wake modes and for pointing the plugin at your own Kumiban.

### Why no agent framework or MCP SDK (for now)

Kumiban doesn't run a model. Your agent (Claude Code, Codex, Cursor and others) runs its own loop and calls Kumiban's tools, so the server needs no agent framework such as LangChain or LangGraph: each tool call is one lookup, one schema check and one function.

The MCP server is a small hand-written JSON-RPC handler on Hono ([src/server/agents/mcp.ts](src/server/agents/mcp.ts), about 300 lines) rather than `@modelcontextprotocol/sdk`. Kumiban needs only part of the protocol (initialize, ping, tools, resources, one prompt, the event stream), and keeping sessions and sign-in in Postgres lets any replica serve any agent, which the SDK's in-memory session store doesn't. The cost is tracking protocol changes by hand; if Kumiban needs more of the protocol (sampling, elicitation), the SDK is the first thing to revisit. The decision is in [DECISIONS.md](DECISIONS.md) (2026-12-08) and SPEC §6.2.

## Docs

| Doc | For |
|---|---|
| [docs/connect-your-agent.md](docs/connect-your-agent.md) | Connecting an agent: every client, tokens, REST, the Claude Code plugin |
| [docs/self-hosting.md](docs/self-hosting.md) | Running your own Kumiban: Docker, environment, jobs, storage, backups |
| [docs/slack.md](docs/slack.md) | Slack DMs and workspace channels, the Slack app |
| [docs/webhooks.md](docs/webhooks.md) | Workspace webhooks: events, payloads, signatures, retries |
| [docs/agent-playbook.md](docs/agent-playbook.md) | The default instructions agents get |
| [docs/README.md](docs/README.md) | Every other doc, including testing and releases |
| [SPEC.md](SPEC.md) | The product spec: behaviour, permissions, data model, agent API, screens |
| [CHANGELOG.md](CHANGELOG.md) | Every change, newest first |

The clickable prototype in [`prototype/index.html`](prototype/index.html) is the visual reference for the app; it opens from disk with demo data.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: open an issue before large changes, follow [SPEC.md](SPEC.md) (propose spec changes in the same pull request), add a line to [CHANGELOG.md](CHANGELOG.md) for every change, and sign off your commits (DCO). Contributions are licensed under the same license as the project. For development, `docker compose up -d` starts Postgres and Mailpit, `npm run dev` runs the server and `npm run dev:web` the web app; tests run with `npm test` on an in-memory Postgres ([docs/testing.md](docs/testing.md)).

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Found a vulnerability? Don't open a public issue. Report it through GitHub's **Report a vulnerability** button or email **support@kumiban.com**. See [SECURITY.md](SECURITY.md).

## License

Kumiban is licensed under the [Functional Source License, Version 1.1, MIT Future License](LICENSE.md) (FSL-1.1-MIT), a [Fair Source](https://fair.io) license.

- **You can** use, copy, change and self-host Kumiban for any purpose that isn't competing, including inside your company, for your clients' projects, and for research or teaching.
- **You can't** offer Kumiban, or a product made from it, to others as a commercial product or service that competes with Kumiban.
- **After two years** each release becomes available under the MIT License.

Third-party fonts and icons are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The Kumiban name and logo are not covered by the code license; please don't use them for a different product or a fork you distribute.
