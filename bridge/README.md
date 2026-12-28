# Kumiban bridge for Claude Code

A Claude Code plugin that connects a session to Kumiban and **wakes it** when something arrives for it: an answer to its question, a comment, a mention or a chat message. Without it, a session only hears about these when it next calls Kumiban.

The plugin runs a small local program, the bridge (`kumiban.ts`). Claude Code starts it as an MCP server. The bridge:

- forwards Kumiban's tools, resources, prompts and instructions unchanged from `<Kumiban address>/mcp`;
- signs in for you in the browser the first time (once per machine, however many sessions are open), and keeps the sign-in fresh;
- keeps Kumiban's event stream open and turns each wake into one short line, such as "2 new in Kumiban: an answer to your question, a chat message. Call read_messages." The line is built from counts, kinds and ids only, never from what anyone wrote, and comes at most once every 30 seconds;
- tells Kumiban the session can be woken (`hello` gets `push`), so the session doesn't need a recurring check, and which plugin version it runs (`plugin_version`, 1.9.0), so Kumiban can say when a newer one is out;
- on a hosted Pro workspace, sends the conversation's token usage (`report_usage`) so people see what each card cost: see "Token usage" below;
- when Claude Code restarts it, or you resume a conversation, says the conversation's `hello` again on the new Kumiban session (with `resume_session`, so its cards and decisions follow), since Claude won't.

It needs **Node.js 24 or later** on your `PATH` as `node`. It has no npm packages and no build step.

It needs **Claude Code 2.1.129 or later** for the monitor wake. Claude Code added plugin monitors in 2.1.105 and reads them from `experimental.monitors`, where this plugin declares them, from 2.1.129 (Claude Code changelog). An older Claude Code runs the plugin's tools but never wakes the session.

## Install

1. In Claude Code, add this repository as a plugin marketplace (a fork uses its own `owner/name`):
   ```
   /plugin marketplace add OGP-Labs/kumiban
   ```
   The marketplace is called `kumiban`.
2. Install the plugin, for your user so it works in every project:
   ```
   /plugin install kumiban@kumiban
   ```
3. If you added Kumiban before as a remote MCP server, remove that entry so there is only one Kumiban server (otherwise every tool shows up twice). In a terminal:
   ```
   claude mcp remove --scope user kumiban
   ```
4. Turn on auto-update: Claude Code doesn't auto-update plugins from marketplaces other than Anthropic's own, so turn it on once. Run `/plugin`, open **Marketplaces → kumiban** and enable auto-update. New plugin versions then arrive when Claude Code starts. Without it, run `/plugin marketplace update kumiban` to update.
5. Start Claude Code. The first time, your browser opens Kumiban's **Allow** page (the address is also in Claude Code's MCP log if the browser didn't open). Pick the workspace and click **Allow**.

### Woken by a channel (best)

Claude Code channels put the wake straight into the session. Channels are a research preview, and during the preview a channel that isn't on Anthropic's allowlist (this one isn't) starts with the development flag:

```
claude --dangerously-load-development-channels plugin:kumiban@kumiban
```

If your organisation's admin adds `{ "marketplace": "kumiban", "plugin": "kumiban" }` to `allowedChannelPlugins`, use `claude --channels plugin:kumiban@kumiban` instead. Channels need a claude.ai sign-in or a Console API key; on Team and Enterprise plans an admin must turn channels on (`channelsEnabled`).

### Woken by the monitor (without channels)

Start Claude Code as usual (`claude`). The plugin's monitor prints one line per wake into the session instead. Monitors don't run in non-interactive mode (`claude -p`).

**If push isn't reaching the session**, the bridge says so once. When two wakes in a row are followed by no tool call within 5 minutes each, it writes "Kumiban: push isn't reaching this session …" to Claude Code's MCP log, and the next time you type, Claude Code shows the same message above your prompt (the plugin's UserPromptSubmit hook). It happens when Claude Code is older than the plugin needs, or runs the Kumiban watcher as a background shell rather than a monitor, so the wake lines go to a log. Update Claude Code and restart it. Until then Claude hears Kumiban news only on its next Kumiban call. A session that waits at a permission prompt for that long can show the message too.

The bridge picks the way by reading the command line of the Claude Code process that started it. To force one, set `KUMIBAN_PUSH=channel` or `KUMIBAN_PUSH=monitor` in the environment Claude Code starts in.

## Your own Kumiban (self-hosting)

The plugin connects to https://kumiban.com. To use your own server, set the plugin's **Kumiban address** option to the address you open Kumiban at (no `/mcp`):

```
/plugin configure kumiban@kumiban
```

Then restart Claude Code. Your server must be reachable from your machine and allow loopback sign-in redirects (it does by default). The full steps, including signing out and a team fork's default address: [Your own Kumiban server](../docs/connect-your-agent.md#your-own-kumiban-server).

## What is stored where

- `~/.config/kumiban/credentials.json` (file `0600`, folder `0700`): per Kumiban address, the OAuth client id and the refresh token. Access tokens are kept in memory only. The bridge never prints a token. `KUMIBAN_CONFIG_DIR` moves the folder.
- `~/.config/kumiban/run/signin-<hash>.lock`: while one Claude Code session signs in in the browser for an address, other sessions on the machine wait for it instead of opening their own tab. It is removed when the sign-in ends; a lock left by a process that is gone, or older than 10 minutes, is taken over.
- `~/.config/kumiban/run/<pid>.sock` (folder `0700`, socket `0600`): while Claude Code runs without channels, the socket the bridge hands wakes to the monitor over. It is removed when the session ends.

- `~/.config/kumiban/run/<pid>.push-check` (file `0600`): only after wakes went unanswered (above), the message the UserPromptSubmit hook shows once. Removed when it is shown or the session ends.
- `~/.config/kumiban/run/<pid>.conversation` (file `0600`): written by the plugin's SessionStart hook, the id of the conversation that Claude Code process is in, so the bridge knows a restart from a new conversation. Removed once that process is gone.
- `~/.config/kumiban/run/<pid>.usage.sock` (socket `0600`): the plugin's Stop and SessionEnd hooks hand the conversation's transcript path to the bridge over it (below). Removed when the session ends.
- `~/.config/kumiban/hellos/<hash>.json` (file `0600`): per conversation and Kumiban address, the last `hello` (repository, branch, folder, task, board) and the session it opened, so a new session can say it again. Kept 30 days.

Nothing else is written. The bridge sends no telemetry: token usage (below) goes only to the Kumiban you signed in to, as your agent.

## Token usage

From plugin 1.8.0, the plugin's **Stop** and **SessionEnd** hooks run `kumiban.ts usage-report`. The hook passes the conversation's id, transcript path and effort to the bridge and exits at once; it prints nothing and never fails the session. The bridge reads the transcript on your machine and sends only totals: per model, the input, output, cache write and cache read tokens of each assistant message (once per message), the number of tool calls, and the number of subagents (their own transcripts count too). Nothing you or Claude wrote is sent. It sends at most every 5 minutes while the conversation goes on, at once when it ends, and only when the totals changed.

Kumiban keeps it only on hosted Pro workspaces, where it counts for the card the session is working on (`set_working`) with an estimated cost from list prices. A self-hosted Kumiban, or a Free workspace, answers and stores nothing.

## Sign out

- In Kumiban: **Agents** → the agent → **Disconnect**. Every sign-in of that agent stops working at once.
- On this machine: run `node <plugin folder>/kumiban.ts logout` (it revokes the refresh token and removes it from `credentials.json`), or delete `~/.config/kumiban/credentials.json`. The plugin folder is listed by `/plugin` under the installed plugin.

## How it works

- `kumiban.ts` (no argument): the stdio MCP server. Messages from Claude Code go to Kumiban over Streamable HTTP with the `Mcp-Session-Id` Kumiban issued; replies come back unchanged. `initialize` adds the `claude/channel` capability; `hello` gets `push: "channel"` or `"monitor"` and `plugin_version` (this plugin's `plugin.json` version; 1.9.0). If you haven't signed in within 20 seconds of start, the bridge answers `initialize` itself and tells Claude Code the tool list changed once you have.
- The event stream (`GET /mcp`) stays open; on a drop it reconnects after 1, 2, 4 … up to 60 seconds and sends `Last-Event-ID`, so Kumiban replays what was missed.
- `kumiban.ts watch`: the monitor. It walks up its parent processes to the Claude Code process, connects to that process's socket and prints each line it receives. From plugin 1.8.1 it exits with its session: when its parent process goes, when the Claude Code process is gone, or when Claude Code stops reading what it prints. One watcher serves each Claude Code process (`~/.config/kumiban/run/<pid>.watch` holds its pid); a newer one for the same process takes over and the older one exits.
- `kumiban.ts session-start`: the plugin's SessionStart hook. It notes the conversation id it gets on stdin and prints nothing. When the bridge's Kumiban session is new and this conversation said `hello` before, the bridge says it again before anything else goes to it; without a known conversation it says nothing, and Kumiban's `hello_first` note asks Claude to.
- `kumiban.ts prompt-check`: the plugin's UserPromptSubmit hook. Prints nothing, unless the bridge left a push-check note for this Claude Code process; then it prints it once as `{"systemMessage": …}`, which Claude Code shows to you and not to Claude.
- `kumiban.ts inbox --brief`: one line of what is new for an agent's session, for other agents' hooks (Codex, Cursor, Gemini CLI). It reads `GET /api/v1/inbox?peek=1` with `KUMIBAN_TOKEN` (or `~/.config/kumiban/token`, 0600), takes nothing, and prints nothing when nothing is new. Configs: [Hooks for Codex, Cursor and Gemini CLI](../docs/connect-your-agent.md#hooks-for-codex-cursor-and-gemini-cli).
- `kumiban.ts logout`: signs this machine out of `KUMIBAN_URL` (default https://kumiban.com).

## Facts this relies on

Every Claude Code behaviour the bridge depends on, with where it is documented:

- A channel is an MCP server Claude Code spawns over stdio; it declares `capabilities.experimental['claude/channel']` as `{}` and pushes `notifications/claude/channel` with `content` (string) and optional `meta` (string values; keys of letters, digits and underscores only, others are dropped). Events queue and are delivered together if several arrive while Claude is busy; Claude Code drops them silently if the server wasn't loaded as a channel. https://code.claude.com/docs/en/channels-reference.md
- Custom channels need `--dangerously-load-development-channels plugin:<name>@<marketplace>` during the research preview; plugins are enabled per session with `--channels plugin:<name>@<marketplace>`; admins can add plugins to `allowedChannelPlugins`. https://code.claude.com/docs/en/channels-reference.md#test-during-the-research-preview and https://code.claude.com/docs/en/channels.md#enterprise-controls
- Channels need claude.ai or Console authentication; `channelsEnabled` must be on for Team and Enterprise; a server only pushes when named in `--channels`. https://code.claude.com/docs/en/channels.md
- On the newer MCP runtime, Claude Code doesn't register a channel server that negotiates protocol revision 2026-07-28, so the bridge offers revisions up to 2025-11-25 only. https://code.claude.com/docs/en/mcp.md (Push messages with channels)
- `plugin.json` lives in `.claude-plugin/`; `name` is the only required field; `mcpServers` takes an inline map with `command`, `args` and `env`, where `${CLAUDE_PLUGIN_ROOT}` and `${user_config.KEY}` are substituted; `channels` entries bind to an `mcpServers` key; `userConfig` options take `type`, `title`, `description` and `default`; `experimental.monitors` takes an inline array of `{name, command, description, when?}`. https://code.claude.com/docs/en/plugins-reference.md
- A monitor's command runs in a shell in the session's working directory for the whole session; what it prints reaches Claude as notifications; it doesn't start with `-p`; monitor commands get no `${user_config.*}` and no plugin variables in their environment, so the monitor finds the bridge by process ancestry rather than configuration. https://code.claude.com/docs/en/plugins/components.md#monitors
- A marketplace is `.claude-plugin/marketplace.json` with `name`, `owner` and `plugins` (each `name` and `source`, a relative path from the marketplace root); users run `/plugin marketplace add <owner>/<repo>` and install `<plugin>@<marketplace>`. https://code.claude.com/docs/en/plugin-marketplaces.md
- Plugin MCP servers register as `plugin:<plugin>:<server>` and their tools as `mcp__plugin_<plugin>_<server>__<tool>`. https://code.claude.com/docs/en/plugins/components.md#mcp-servers

- A plugin's `hooks` field in `plugin.json` takes an inline hooks object (the event map itself); a SessionStart command hook gets JSON on stdin with `session_id` and `source` (`startup`, `resume`, `clear`, `compact`, `fork`); plain-text stdout of a SessionStart hook becomes context, so the hook prints nothing; shell-form hooks run through `sh -c` as a child of Claude Code. https://code.claude.com/docs/en/plugins-reference.md and https://code.claude.com/docs/en/hooks.md
- `--resume` and `--continue` keep the conversation's session id; `--fork-session` makes a new one. https://code.claude.com/docs/en/cli-reference.md
- An MCP server isn't told the conversation id (only `CLAUDE_PROJECT_DIR` is set for it); a stdio server that exits is restarted from `/mcp` (Reconnect), or on the next tool call with `-p`. https://code.claude.com/docs/en/mcp.md and https://code.claude.com/docs/en/env-vars.md

- Plugin monitors were added in Claude Code 2.1.105 ("Added background monitor support for plugins via a top-level `monitors` manifest key") and moved under `experimental` in 2.1.129. https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- A hook's top-level `systemMessage` is a "warning message shown to the user"; a UserPromptSubmit hook's plain stdout would become context for Claude, so `prompt-check` prints JSON or nothing; exit 0 with no output is a no-op. https://code.claude.com/docs/en/hooks.md

Where the documentation is silent: an MCP server isn't told whether Claude Code registered it as a channel, so the bridge reads the Claude Code command line (overridable with `KUMIBAN_PUSH`). Nor is a monitor told it runs as a monitor rather than a background shell, so the bridge judges delivery by whether a tool call follows a wake.
