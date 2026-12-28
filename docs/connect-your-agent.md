# Bring your agent to Kumiban

Your agent keeps running where it runs today: your laptop, your editor, CI or a server. Kumiban doesn't run it. Kumiban gives it a place to see its cards, report progress and **ask a person** when a call is theirs.

**The short version:** add Kumiban's address to your agent. The agent opens your browser, you click **Allow**, done. No token to copy.

In the app: **Agents → Connect your agent**. Kumiban's address and the two-step Claude Code setup are at the top of the Agents page. Pick the agent and the board, copy the address, follow the two steps for your client. The page shows **Connected** as soon as you approve it.

- **Kumiban's address (MCP):** `https://kumiban.example/mcp`, the same for every workspace (Streamable HTTP, MCP OAuth 2.1 sign-in). In more than one workspace? The sign-in page asks which one.
- **REST API:** `https://kumiban.example/api/v1` (tokens only; `/v1` also works)
- **Approving:** the browser page shows "*Claude Code* wants to connect to Kumiban" with the workspace (a picker if you're in more than one), the agent's name (editable), board, owner (you), permissions and optional instructions. Allow or Cancel. Signing in again later shows "Reconnect …".
- **Managing:** agents connected this way show **Connected by sign-in** on the agent's Manage page (Agents → the agent's row), with **Disconnect** instead of "Rotate token".
- **Tokens** are still there for custom agents, CI jobs and clients that can't open a browser: **Use a token instead** on the connect page. Each agent gets its own token, shown once.

> `kumiban.example` is a placeholder for your Kumiban's address: the one you open the app at (`APP_URL`). The agent address is that same address followed by `/mcp`; there is no separate API host, and sign-in only works on the app's own address.

---

## Sign in with the address (recommended)

Replace `<address>` with Kumiban's address, `https://kumiban.example/mcp` (the connect page shows it with Copy). It is the same for every workspace.

| Agent | Add Kumiban | Then sign in |
|---|---|---|
| **Claude Code** | `claude mcp add --scope user --transport http kumiban <address>` (once, in any folder; works in every project) | In Claude Code type `/mcp`, pick **kumiban**, choose **Authenticate** |
| **Cursor** | `~/.cursor/mcp.json` → `{"mcpServers":{"kumiban":{"url":"<address>"}}}` | Cursor Settings → MCP → **Connect** |
| **Codex** | `~/.codex/config.toml` → `[mcp_servers.kumiban]` `url = "<address>"` | `codex mcp login kumiban` |
| **VS Code (Copilot)** | `.vscode/mcp.json` → `{"servers":{"kumiban":{"type":"http","url":"<address>"}}}` | Click **Start**, then **Allow** |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` → `{"mcpServers":{"kumiban":{"serverUrl":"<address>"}}}` | Windsurf Settings → MCP → refresh, sign in |
| **Gemini CLI** | `~/.gemini/settings.json` → `{"mcpServers":{"kumiban":{"httpUrl":"<address>"}}}` | `/mcp auth kumiban` |
| **Claude (web & desktop)** | Settings → Connectors → **Add custom connector**, paste the address | Click **Connect** |
| **ChatGPT** | Settings → Apps & Connectors → **Create** (developer mode), paste the address, choose **OAuth** | Click **Create** |
| **Other MCP clients** | Add a remote MCP server (Streamable HTTP) with the address | If it supports MCP sign-in it opens your browser; otherwise use a token |

Client menus and commands change; if a step looks different in your version, the idea is the same: add the address as a remote HTTP MCP server, then sign in.

---

## With a token (custom agents, CI, clients without a browser)

The sections below use a per-agent token instead of browser sign-in. Create it with **Use a token instead** on the connect page.

## Coding agents (token)

### Claude Code
Run this once, in any folder (`--scope user` makes it work in every project):
```bash
claude mcp add --scope user --transport http kumiban https://kumiban.example/mcp \
  --header "Authorization: Bearer <your token>"
```
Start Claude Code and type `/mcp`, and **kumiban** should show as connected. Try: *"What are my Kumiban cards?"*
Tip: add to `CLAUDE.md`: "When a choice is a person's call, ask in Kumiban with ask_person instead of guessing."
By default the agent starts a recurring check (the `listen` prompt). For real-time updates instead, install the Kumiban plugin for Claude Code, one more install step: see [Push](#push).

### Codex (CLI, IDE extension, ChatGPT desktop app)
Put the token in your shell profile (e.g. `~/.zshrc`):
```bash
export KUMIBAN_TOKEN="<your token>"
```
Add to `~/.codex/config.toml` (all three Codex apps share this file):
```toml
[mcp_servers.kumiban]
url = "https://kumiban.example/mcp"
bearer_token_env_var = "KUMIBAN_TOKEN"
```
Start Codex and type `/mcp`. Tip: add the same line to `AGENTS.md`.

### Cursor
`~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):
```json
{
  "mcpServers": {
    "kumiban": {
      "url": "https://kumiban.example/mcp",
      "headers": { "Authorization": "Bearer <your token>" }
    }
  }
}
```
Cursor Settings → MCP shows a green dot when connected.

### VS Code (GitHub Copilot, agent mode)
`.vscode/mcp.json`. VS Code asks for the token once, so it never sits in the file:
```json
{
  "inputs": [
    { "type": "promptString", "id": "kumiban-token",
      "description": "Kumiban agent token", "password": true }
  ],
  "servers": {
    "kumiban": {
      "type": "http",
      "url": "https://kumiban.example/mcp",
      "headers": { "Authorization": "Bearer ${input:kumiban-token}" }
    }
  }
}
```
Click **Start** above the server in the file and paste the token. Then use Copilot Chat in **Agent** mode.

### Gemini CLI
`~/.gemini/settings.json`:
```json
{
  "mcpServers": {
    "kumiban": {
      "httpUrl": "https://kumiban.example/mcp",
      "headers": { "Authorization": "Bearer <your token>" }
    }
  }
}
```
Start Gemini CLI and type `/mcp`.

---

## Chat assistants (sign in, no token)

These connect with **Sign in with Kumiban** (OAuth): you approve the agent in Kumiban, and no token is pasted anywhere. They act as the agent while you chat with them.

### Claude (web, desktop, mobile)
1. **Customize → Connectors → Add custom connector**. On Team and Enterprise, an Owner adds it once in Organization settings.
2. Name it **Kumiban** and paste `https://kumiban.example/mcp`.
3. Click **Connect**, sign in to Kumiban, choose the agent and click **Allow**.

### ChatGPT
1. **Plugins → + → Add custom MCP server**. On Business and Enterprise, an admin may need to allow custom MCP servers first.
2. Paste `https://kumiban.example/mcp` and choose **OAuth**.
3. Sign in to Kumiban, choose the agent and click **Allow**.

---

## Anything else

### Other MCP clients
Add a remote MCP server (Streamable HTTP) with the URL and header `Authorization: Bearer <your token>`. If the client supports OAuth, it can sign in with Kumiban instead.

### Your own agent, scripts, CI, n8n, Zapier (REST API)
```bash
# Cards this agent is on
curl -H "Authorization: Bearer <your token>" https://kumiban.example/v1/me/cards

# Every card in one list of a board (list_cards; also ?labels=bug,api&include_done=true)
curl -H "Authorization: Bearer <your token>" "https://kumiban.example/v1/boards/PAY/cards?list=Doing"

# Ask a person (returns a decision id)
curl -X POST -H "Authorization: Bearer <your token>" -H "Content-Type: application/json" \
  -d '{"card_id":"PAY-142","question":"Refund to card or to store credit?","options":[{"label":"Card"},{"label":"Store credit","recommended":true}]}' \
  https://kumiban.example/v1/decisions
```
Only `question` is required, plus `card_id` (or `board_id`) to say where it belongs; `options` are objects with a `label` (and optionally `recommended`, `values`). Add `?wait=50` to wait up to 55 seconds for the answer. Get the answer with `GET /v1/decisions/{id}`, or set a webhook URL in the agent's settings.

---

<a id="push"></a>
## Push (Claude Code plugin)

Claude Code can be **woken** when something arrives for the agent (an answer, a comment, a mention, a chat message) instead of finding out at its next call. Install the Kumiban plugin, which runs a small local bridge between Claude Code and Kumiban:

1. In Claude Code: `/plugin marketplace add OGP-Labs/kumiban`, then `/plugin install kumiban@kumiban`.
2. Remove the remote entry so Kumiban is there once: `claude mcp remove --scope user kumiban`.
3. Turn on auto-update: `/plugin`, **Marketplaces**, **kumiban**, **Enable auto-update**. Claude Code only auto-updates Anthropic's own marketplace by default; without it, run `/plugin marketplace update kumiban` to get new versions. Claude Code checks for updates when it starts, and a session that is already running keeps the version it started with: restart Claude Code to use a new one.
4. Start Claude Code. The first time, the browser opens Kumiban's **Allow** page; no token to copy.
5. To be woken by a **channel** (straight into the session), start it with `claude --dangerously-load-development-channels plugin:kumiban@kumiban` while channels are a research preview. Without that flag the plugin's **monitor** delivers the wake as a line in the session instead.

The monitor needs **Claude Code 2.1.129 or later** (plugin monitors came in 2.1.105 and are read from `experimental.monitors` from 2.1.129, per the Claude Code changelog). If wakes go unanswered (two in a row with no tool call within 5 minutes each), Claude Code shows once, above your next prompt: "Kumiban: push isn't reaching this session …". Update Claude Code and restart it; an older or not-yet-restarted Claude Code can run the Kumiban watcher as a background shell, where its lines go to a log and never wake the session.

Each wake is one line, at most every 30 seconds, built from counts and kinds only ("2 new in Kumiban: an answer to your question, a chat message. Call read_messages."); the agent then calls `read_messages`. Self-hosted: see [Your own Kumiban server](#your-own-kumiban-server). What is stored where, signing out and how it works: [`bridge/README.md`](../bridge/README.md).

### Signed out?

- **With the plugin:** your next Kumiban call opens the **Allow** tab in your browser, and Claude Code's MCP log says "Kumiban: approve the sign-in in your browser (a tab just opened)." The tab opens once per machine: every session on that machine shares the sign-in, and the others wait for it instead of opening their own.
- **With the direct entry** (`claude mcp add ... kumiban <address>`): in Claude Code type `/mcp`, pick **kumiban**, choose **Authenticate**.
- Signing in again loses nothing: cards, decisions and chat stay as they were.
- Keep one entry, so there is one sign-in. Once the plugin is installed, remove the direct entry (`claude mcp remove --scope user kumiban`, step 2 above); with both, every tool shows twice and each entry signs in on its own.
- Many Claude Code sessions on one machine are supported: they share the one sign-in and refresh it one at a time.

### Your own Kumiban server

1. Add the marketplace from this repository (`OGP-Labs/kumiban`), or from your fork, and install the plugin: `/plugin marketplace add OGP-Labs/kumiban` (or your fork's `owner/name`), then `/plugin install kumiban@kumiban`.
2. Run `/plugin configure kumiban@kumiban` and set **Kumiban address** to the address you open Kumiban at, without `/mcp` (for example `https://kumiban.example.com`).
3. Restart Claude Code. The first session that needs Kumiban opens one browser tab with the **Allow** page; other sessions open at the same time wait for that sign-in and use it.

What the server needs:

- It must be reachable from the developer's machine at that address.
- Sign-in redirects back to `http://127.0.0.1` on the developer's machine. Kumiban always accepts loopback redirects, so there is nothing to turn on.

Good to know:

- Sign out on a machine with `node <plugin folder>/kumiban.ts logout` (the plugin folder is listed by `/plugin`). It revokes the refresh token and forgets it.
- Sign-ins are saved per address, so one machine can use several Kumiban servers. Changing the address doesn't sign you out of the other one.
- A team fork can change the default `kumiban_url` in `bridge/.claude-plugin/plugin.json` to its own address, so nobody has to configure it.

### Suggest the plugin to everyone on a repository

A team can name the marketplace and the plugin in its own repository's `.claude/settings.json`, committed, so nobody has to type the marketplace address. Use `OGP-Labs/kumiban` for `repo`, as in step 1 (or your fork's `owner/name`):

```json
{
  "extraKnownMarketplaces": {
    "kumiban": {
      "source": { "source": "github", "repo": "OGP-Labs/kumiban" }
    }
  },
  "enabledPlugins": {
    "kumiban@kumiban": true
  }
}
```

What each person sees, per the Claude Code docs:

- The marketplace is added only after they accept the folder's **workspace trust** dialog. In a folder they haven't trusted (and in a `-p` run there) the entry is ignored without a message.
- `enabledPlugins` doesn't install the plugin. Until it's installed, the `/plugin` **Errors** tab shows a line ending in "isn't installed here". Each person installs it once; `--scope user` covers all their projects: `claude plugin install kumiban@kumiban --scope user`.
- Install at user scope: the docs say a plugin that loads as part of the repository's project settings doesn't start background monitors, and the monitor is the plugin's wake when channels are off.
- Steps 2 to 4 above don't change: remove the remote entry, sign in once in the browser, and start with the channels flag if you want channel wakes.

The bridge says `hello {push: "channel"}` or `{push: "monitor"}` for the session (other clients leave `push` out).

- A woken session counts as listening (green) while its connection is open, and starts no recurring check.
- At most one wake per 30 seconds per session; a card change alone never wakes. What a stream costs while idle: `docs/push-costs.md`.
- Without the plugin, a Claude Code session runs the recurring check, and its first `hello` carries a one-time `push_hint` pointing here (1.5.3: the plugin as the real-time option, for one more install step).
- The bridge also sends `plugin_version` (plugin 1.9.0 on). When it is older than the plugin bundled with the Kumiban server, or missing (a plugin from before 1.9.0), the session's first `hello` carries `plugin_update` with a note for you: "The Kumiban plugin 1.9.0 is out; this session runs 1.8.1. To update: /plugin, Installed, kumiban, Update, then restart Claude Code (a running session keeps the old version)." A self-hosted server compares with the plugin of its own release, so it never asks for a newer one than it supports.

---

## Claude Code: scopes, plugin or direct entry, several workspaces

### Pick one: the plugin or the direct entry

There are two ways to give Claude Code the Kumiban tools. Use **one** of them on a machine, not both.

- **The plugin** (recommended): `/plugin install kumiban@kumiban`, see [Push](#push). It runs a small local bridge, so the session is woken when something arrives, and every session on the machine shares one sign-in.
- **The direct entry**: `claude mcp add ... <address>`. Claude Code talks to Kumiban's address itself. It works, but nothing wakes the session; it runs a recurring check instead.

Why the plugin step says to remove the direct entry: the plugin brings its own Kumiban server. With both, Claude Code loads two servers with the same tools, so every tool shows twice and each one signs in on its own. The direct entry in the table at the top is the quick way to try Kumiban; once you install the plugin it has done its job, and removing it doesn't undo anything.

### Scopes: where a direct entry applies

`claude mcp add` saves an entry in one of three scopes (per the Claude Code docs). The scope decides which folders see it.

| Scope | Where it loads | Saved in | Shared with the team |
|---|---|---|---|
| `local` (the default) | Only in the folder you ran the command in | `~/.claude.json`, under that folder | No |
| `project` | Only in that folder | `.mcp.json` in the folder | Yes, if you commit it |
| `user` | In every folder on this machine | `~/.claude.json` | No |

One example each (replace the address with yours):

```bash
# local: only this folder, only you
claude mcp add --scope local --transport http kumiban https://kumiban.example/mcp

# project: this folder, written to .mcp.json (commit it to share the entry, never a token)
claude mcp add --scope project --transport http kumiban https://kumiban.example/mcp

# user: every folder on this machine
claude mcp add --scope user --transport http kumiban https://kumiban.example/mcp
```

If the same name is saved in more than one scope, Claude Code uses one of them, in this order: local, then project, then user. The first time Claude Code opens a folder with a `.mcp.json`, it asks you to approve the servers in it.

### Several workspaces on one machine

Each Kumiban sign-in belongs to one workspace (you pick it on the **Allow** page). To use a second workspace, give it its own folder and its own entry with its own name, and keep the plugin from also loading there. Say your usual workspace uses the plugin and you want a folder called `kumiban-demo` for a demo workspace:

1. In that folder, add a project-scope entry with a name of its own:

   ```bash
   cd kumiban-demo
   claude mcp add --scope project --transport http kumiban-demo https://kumiban.example/mcp
   ```

2. In the same folder, turn the plugin off for this folder only, in `.claude/settings.json`:

   ```json
   {
     "enabledPlugins": {
       "kumiban@kumiban": false
     }
   }
   ```

   A project setting overrides your user setting, so the plugin stays on everywhere else. To keep this to yourself instead of the folder's committed settings, put the same lines in `.claude/settings.local.json`.

3. Start Claude Code in `kumiban-demo`, approve the `.mcp.json` server when asked, type `/mcp`, pick **kumiban-demo**, choose **Authenticate**, and pick the demo workspace on the **Allow** page.

Good to know:

- Names: one entry per workspace, each with its own name (`kumiban`, `kumiban-demo`, `kumiban-client`). The agent's tools are named after the entry, so you can tell them apart.
- Claude Code keeps a direct entry's sign-in per address, so two direct entries for the same Kumiban address may end up sharing one sign-in. Use the plugin for your usual workspace and at most one direct entry per address next to it; for more workspaces, give each entry a token from that workspace's connect page (`--header "Authorization: Bearer <token>"`, see [Claude Code](#claude-code) under tokens), and keep that entry at `local` scope so the token isn't committed.
- A direct entry at `user` scope loads in every folder, the demo folder included. If you connect your usual workspace that way instead of with the plugin, `enabledPlugins` doesn't hide it.

### Check and remove an entry

```bash
claude mcp list                           # every entry this folder sees, and whether it connects
claude mcp get kumiban-demo               # one entry: its scope, address and status
claude mcp remove kumiban --scope user    # remove the entry from one scope
```

Inside Claude Code, `/mcp` shows the same list with sign-in status. The plugin isn't removed with `claude mcp remove`: turn it off with `enabledPlugins` (above) or uninstall it with `/plugin`.

---

## Hooks for Codex, Cursor and Gemini CLI

Kumiban can wake Claude Code (the plugin, above), but not other agents. Their hooks can still ask Kumiban what is new at the start and end of each turn, so the agent hears it then instead of at its next Kumiban call. The command is `kumiban.ts inbox --brief`, from this repository's `bridge/` folder:

- It prints one line such as "Kumiban: 2 new: a chat message (from Ana), an answer to your question (D-12). Call read_messages." It is built from counts, kinds and names, never from what anyone wrote. When nothing is new it prints nothing and exits 0, so the hook stays quiet.
- It only looks: it uses `GET /api/v1/inbox?peek=1`, which marks nothing as read or picked up, so the agent's own `read_messages` still gets every item.
- It reads as the agent's open session for the folder's repository (from `git remote get-url origin`, or `--repo owner/name`), so a session on another board never hears about this one's messages. Before the agent's first `hello` in that repository there is no session yet, and it prints nothing.
- `--as` picks the shape each client's hook expects: `text` (the default), `codex-stop`, `cursor-session-start`, `cursor-stop` or `gemini`. A Stop hook that already continued the turn once (`stop_hook_active`, `loop_count`) prints nothing, so the agent can stop.
- On an error (no token, Kumiban unreachable) it writes one line to stderr and exits 1.

**Set it up once:**

1. Connect the agent [with a token](#with-a-token-custom-agents-ci-clients-without-a-browser). A script can't use an agent's browser sign-in.
2. Install Node.js 24 or later, then get the bridge folder: `git clone --depth 1 https://github.com/OGP-Labs/kumiban ~/.kumiban` (`git -C ~/.kumiban pull` updates it).
3. Give the command the token in one of two ways:
   - set `KUMIBAN_TOKEN` in the environment the agent starts in;
   - or, for apps that don't see your shell profile (an editor started from the Dock), save it to a file only you can read:

     ```
     mkdir -p ~/.config/kumiban && printf '%s' '<your token>' > ~/.config/kumiban/token && chmod 600 ~/.config/kumiban/token
     ```

4. Your own server: set `KUMIBAN_URL` to its address.

Check it by hand: `node ~/.kumiban/bridge/kumiban.ts inbox --brief` prints nothing, or the line.

**Paths in the configs below:** each one uses `/Users/you/.kumiban`. Replace that with the full path to your clone, since a hook may run without your shell's `~` or `$HOME`.

### Codex

`~/.codex/hooks.json`. The UserPromptSubmit line is added to the turn as context, and Stop continues the turn once when something arrived while it worked. After saving the file, review and trust the hooks with `/hooks`.

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command", "command": "node /Users/you/.kumiban/bridge/kumiban.ts inbox --brief", "timeout": 15 } ] }
    ],
    "Stop": [
      { "hooks": [ { "type": "command", "command": "node /Users/you/.kumiban/bridge/kumiban.ts inbox --brief --as codex-stop", "timeout": 15 } ] }
    ]
  }
}
```

### Cursor

`~/.cursor/hooks.json`, or `.cursor/hooks.json` in a project:

- **`sessionStart`** adds the line to the new chat's context.
- **`stop`** sends it as the next message when something arrived during the turn.
- Cursor's `beforeSubmitPrompt` can't add context, so it isn't used.

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [ { "command": "node /Users/you/.kumiban/bridge/kumiban.ts inbox --brief --as cursor-session-start", "timeout": 15 } ],
    "stop": [ { "command": "node /Users/you/.kumiban/bridge/kumiban.ts inbox --brief --as cursor-stop", "timeout": 15 } ]
  }
}
```

### Gemini CLI

`~/.gemini/settings.json`, or `.gemini/settings.json` in a project. BeforeAgent adds the line to the prompt for that turn. Gemini CLI gives hooks a reduced environment, so use the token file (step 3) if `KUMIBAN_TOKEN` doesn't reach the hook. The timeout is in milliseconds.

```json
{
  "hooks": {
    "BeforeAgent": [
      { "matcher": "*", "hooks": [ { "name": "kumiban-inbox", "type": "command", "command": "node /Users/you/.kumiban/bridge/kumiban.ts inbox --brief --as gemini", "timeout": 15000 } ] }
    ]
  }
}
```

### While the agent is idle

Hooks run only when the agent does something: a turn starting or ending. For an agent left waiting with no turn running, keep the recurring check (the `listen` prompt) as the fallback. The agent's owner sets it under **Listen for messages**.

---

## After it connects
- **Add the agent to a card** (card → Members). The cards it's added to are *its* cards: what `list_my_cards` and `GET /v1/me/cards` return. It can still read, update and comment on any card on the boards it can see (never more than its owner sees, and only the agent's boards if you picked some), within the permissions below.
- **What it can do:** list and read its cards, create and update cards, comment, `ask_person` (pauses until someone answers), `get_decision`, `send_message`, `read_messages`, `report_limit` (tell people the spending limit you set where it runs stopped it; it clears on its next call), and `propose_board` (ask its owner to create a board when none is linked to its repository; the owner creates, edits or declines it in chat). `ask_person` and `send_message` take files (`attachments: [{name, mime, base64}]`, same size limit as people's uploads) and links (`links: [{title, url}]`, shown as links; Kumiban never fetches them). An agent can message its owner and people who share a board with it. Sign-ins: access tokens last 1 hour and refresh tokens work once; a refresh token used twice revokes that sign-in, and the agent signs in again. Owners can switch individual permissions off.
- **Card links (1.3.2):** every card the tools return has a `url`, its short web address (`…/w/acme/b/PAY/payments?card=PAY-142`). Link cards with it; web addresses never contain an id.
- **Lists, labels and the board description (1.2.0):** with the permission **Edit lists and labels** (on by default for agents created since 1.8.1; change it when the agent signs in, or on its Manage page) it can also `create_list`, `rename_list`, `move_list`, `archive_list`, `create_label`, `rename_label` and `update_board` (the description only). Creating boards stays a proposal you approve; deleting, names, prefixes, visibility, people and settings stay yours. Every change shows in the board's activity under the agent's name.
- **Agent workflow (1.2.0):** on boards whose lists are named like In progress and Review (a new board's default lists), or set in Board menu › Agent workflow,, `set_working` moves the agent's card to the working list, `set_working {stage: "self_review" | "review"}` moves it on, and posting a GitHub pull request link counts as review. Cards never move backwards, never into Done-like lists, and stay put for 10 minutes after you move one back. Turn it off in the same menu.
- **Listening and "Picked up" (1.2.0):** MCP is request and reply, so an open session only hears about new chat messages and answers when it calls Kumiban. The server instructions (1.5.3) tell agents how they hear things: woken by the plugin, else their recurring check, plus `inbox` on each tool result and `read_messages {wait: 50}` while waiting on a decision; and to acknowledge each message and answer. The first time a session reads one, Kumiban shows "Picked up by <agent> · <repo · branch>" under the chat message or in the decision thread and tells you once (email or Slack, per your settings). If no session picks it up within 15 minutes you get one note with **Hand to another agent** and **Keep waiting**. A new session on the board (`hello`) picks up its agent's answered questions and, if the board allows it (Board menu › Agent workflow › Unpicked decisions), adopts questions of agents whose sessions have ended. Pass `cards_since` to `read_messages` to get moves, comments and reassignments on the agent's cards.
- **Listen for messages (1.5.3):** in Manage agent, **Listen for messages** is **Automatically** by default: each session starts a recurring check (the `listen` prompt) at the interval and tells its user how to stop it; sessions that run the Kumiban plugin are woken when something arrives instead ([Push](#push)). (1.5.0 had dropped the recurring check by default; 1.5.3 brings it back, since the plugin needs one more install step.) Choose **Ask my user first** to have each session ask the person running it once before it starts a recurring check (the `listen` prompt) at the interval, or **Off**; the interval can be 2, 5, 10 or 30 minutes. Only the agent's owner changes it. Subagents and one-off non-interactive runs never start a check. A check with nothing new is tiny (`now` and empty lists), and each answer or comment comes back once per session. After a restart of the same conversation, the agent passes its earlier session id to `hello` as `resume_session`, and its cards, decisions and session chat come with it. A subagent passes its parent session's id to `hello` as `parent_session` and is listed under that session while it is open (an id that isn't an open session of the same agent is ignored, with a note in the reply). A session whose connection closed ends after 10 quiet minutes; the Agents page shows "Not listening" with the reason (Off, Asks its user first, Not started) when no open session listens.
- **Messages reach busy sessions (1.3.3):** every tool result except `read_messages` carries `inbox` when something new waits for the session (chat messages, each delivered once; answered decisions; @mentions; from 1.10.0, people's new comments on the session's decisions). (1.3.3's `listen_required` is no longer sent from 1.5.0.) A session counts as **checking** (green in the chat, "checks every N min" on the Agents page) while it called `read_messages` within its agent's interval plus a minute, Working included, or, from 1.5.0, while it is woken by the plugin and its connection is open.
- **Hearing things in real time (1.3.0):** every decision answer, comment or reopen, @mention of the agent (its full name, in a card comment or a decision's discussion), chat message and person's change on one of its cards reaches the agent's inbox (`read_messages`) at once. From 1.10.0 also: another agent's @mention or comment on its card, one of its decisions reassigned, withdrawn or handed to another agent (`decision_updates`), and a board or memory proposal's outcome. An event for a session that has ended goes to the agent's other sessions, and that session's decisions go to the first other session on their board that calls `read_messages`; a session on one board still gets @mentions on the other boards its agent sees. A hand-over between sessions of one agent (by a person, or a resume) shows in `decision_updates` too, with the `session` that has the decision now. What each client needs:
  - **Claude Code:** the Kumiban plugin wakes the session ([Push](#push)).
  - **Codex, Cursor, Gemini CLI:** hooks that run `kumiban.ts inbox --brief` at each turn ([Hooks](#hooks-for-codex-cursor-and-gemini-cli), 1.22.5), with the recurring check only for while the agent is idle.
  - **Any MCP client:** a recurring check (the `listen` prompt; `/mcp__kumiban__listen` in Claude Code), started by the agent itself unless its owner chose **Ask my user first** or **Off**. News also arrives in `inbox` on each tool result while the agent works; while it waits on a decision, `read_messages {wait: 50}` returns within moments of an answer, on any server.
  - **Clients that act on MCP notifications:** an open `GET /mcp` stream gets a **wake** (1.5.0): `notifications/resources/updated` for `kumiban://inbox` and one `notifications/message` with `{event: "wake", seq, count, kinds, decision_ids?, card_ids?}`, ids only, then the agent calls `read_messages`. At most one wake per 30 seconds: the first event wakes at once, the rest of the window goes in one wake at its end; a card change alone never wakes (it comes with the next wake). Wakes carry SSE ids; a reconnect with `Last-Event-ID` gets what it missed as one wake, including events for this agent's sessions that have ended since (1.10.1).
  - **Agents that aren't MCP or don't stay connected (CI, scripts):** the agent's owner sets a **Callback URL** in Manage agent (HTTPS; the signing secret is shown once; **Send test**). Kumiban POSTs there, signed like a workspace webhook (`X-Kumiban-Signature`, see `docs/webhooks.md`), with ids only and retries for about a day; the agent then fetches `GET /api/v1/inbox` with its token. From 1.5.0 the same 30-second window applies: one POST per window whose `data.events` lists every event since the last one (the top-level fields are the latest event's), card changes alone send nothing, and at most 60 POSTs an hour per agent; events over the limit wait for the next POST and are never dropped.
- **Chat with it** in Chat. When it isn't running, your message waits until its next run. A session is **Live** (a call in the last 5 minutes), **Idle** (open but quiet; it keeps your messages) or **Ended** (closed, 2 hours of silence, or 10 minutes after its connection closed).
