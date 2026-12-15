# Slack

Kumiban talks to Slack in two ways, both through your own Slack app:

- **Personal DMs.** Each person connects Slack for themselves and gets their own notifications (questions for them, answers to questions they asked themselves, mentions, reminders) as DMs, under their own settings and active hours. Since 1.12.0 these DMs are two-way: answer a decision with a button in its DM, and ask the Kumiban app what is waiting on you.
- **Workspace channels** (1.12.0). An owner or admin connects Slack once for the Kumiban workspace and picks which public channels get which events, per board or for all boards.

They can be used together, and they can share one Slack installation. Slack is off until all four variables below are set.

## Set up the Slack app (once per server)

**The quick way (1.14.1):** at api.slack.com/apps choose **Create New App → From a manifest** and paste
[`docs/slack-app-manifest.yaml`](slack-app-manifest.yaml), after replacing every `<APP_URL>` with your server's address
(`APP_URL`). It sets the scopes, the three request URLs, `message.im` and the Messages tab with sending allowed (steps 1
to 5 below). Slack checks the events address, which Kumiban answers only once the four variables of step 6 are set:
if Slack reports it unverified, do step 6, then open **Event Subscriptions** and verify the address again.

**The manual way**, click by click:

1. Create a Slack app at api.slack.com/apps (From scratch).
2. **OAuth & Permissions:**
   - Redirect URL: `<APP_URL>/api/slack/callback`. Both installs use this one address.
   - Bot token scopes: add all six so both kinds of install work:
     - personal install (Settings › Notifications): `chat:write`, `im:write`, `users:read`, `im:history` (reads only the DMs people send the app);
     - workspace install (Settings › Slack): `chat:write`, `chat:write.public`, `channels:read`.
   Each install asks only for its own scopes.
3. **Interactivity & Shortcuts:** turn it on, request URL `<APP_URL>/api/slack/interactivity`. It answers the option buttons on decision DMs. The older `<APP_URL>/slack/actions` still acknowledges clicks, but answers need the new address.
4. **Event Subscriptions:** turn it on, request URL `<APP_URL>/api/slack/events`. Slack checks the address at once (Kumiban answers its challenge, so the server must already have the four variables below). Under **Subscribe to bot events** add `message.im`.
5. **App Home:** under Show Tabs, turn on the **Messages Tab** and tick **Allow users to send Slash commands and messages from the messages tab**.
6. Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` from the app's Basic Information page, and `ENCRYPTION_KEY` to 32 random bytes (`openssl rand -base64 32`) if it isn't set yet. Bot tokens are stored encrypted with a key derived from it; changing it means everyone connects again. Servers set up before 1.17.0 used `SLACK_TOKEN_KEY`, which is still read until the tokens are re-encrypted (`docs/self-hosting.md`, "Upgrading to 1.17.0").

Every request from Slack (button clicks and events) is checked: an HMAC of the timestamp and body with
`SLACK_SIGNING_SECRET`, at most 5 minutes old, compared in constant time. Anything else is refused.

**Upgrading to 1.12.0 with Slack already set up:**

- For workspace channels, add `chat:write.public` and `channels:read`. Personal DMs keep working without them; only channel posting needs them.
- For two-way DMs, add `im:history`, the Interactivity and Event Subscriptions addresses, `message.im` and the Messages Tab (steps 2 to 5).
- Then **reinstall the app** to your Slack workspace: use the banner Slack shows after a scope change, or have one person Disconnect and Connect Slack again in Kumiban, which reinstalls it with the new scopes. Until then, DMs and buttons keep working, but what people write to the app gets no reply.

No new environment variables.

## Kumiban for Slack (the public install page)

`/integrations/slack` (1.13.0) explains the two parts below and has **Add to Slack**: it signs the visitor in first,
then an owner or admin of the workspace they last had open goes straight to that workspace's Slack install (Workspace
channels), and anyone else lands on Settings › Notifications to connect their own DMs. Use this address for a Slack
Marketplace listing; the landing page footer links it as "Slack app".

## Personal DMs

**Compact messages (1.14.1).** Messages carry no "Open decision", "Open card" or other "Open …" buttons: the title (or
the headline, for a list) is the link. Each address is linked once per item, and an item's meta line ("D-23 · Asked by
… · Board · PAY-38") is the last line of the same block, so Slack shows it straight under the answer with no gap. Buttons
that do something stay: the option buttons, **Reply** and **Hand to another agent**. A decision without options has no
button (1.15.5): its title is the way to answer.

Each person connects in Settings › Notifications › **Connect Slack**, and picks there which notifications
come as DMs. The answer to a question your agent asked, and comments on that decision, never come as a DM or an email
(1.15.7): the bell and a workspace channel following "Decision answered" or "Decision commented" carry them. A DM only ever carries what that person can see: when a board turns private without them, nothing about
it reaches them, in Slack or by email. Connecting from a workspace's settings also ties the Slack link to that
workspace, which is where "Asking Kumiban" answers from.

### Answering from Slack

A DM about a decision waiting on you (a new question, several at once, or the hourly reminder) has one button per
option. Click one and Kumiban answers it as you, exactly as if you had clicked it in the app:

- you must be able to see the board, and the decision must be open and waiting on you;
- the answer shows in the decision's history under your name, marked as coming from Slack;
- the buttons in the message turn into "✓ Chosen: A · … · Answered by <you>".

To answer "Something else" with a note, click the decision's title, which opens it in Kumiban. Clicking an option on a decision that was already
answered (in the app, or by an earlier click) changes nothing: the message just shows the answer it has. If Kumiban
can't take your answer (you aren't connected, it isn't waiting on you, or it was withdrawn), you get a short note only
you can see.

With **Minimal email content** on, DMs carry no options, so there are no buttons; answer in Kumiban.

### Asking Kumiban

Open the Kumiban app's **Messages** tab in Slack and write one of these:

| You write | You get |
|---|---|
| `decisions`, `waiting`, "what's waiting on me" | The decisions waiting on you |
| `my cards` | Open cards you own |
| `mentions` | Unread mentions and replies |
| `unread` | Everything unread in your notifications |
| `help`, or anything else | This list |

Replies list at most 10 items, each linking into Kumiban, then "…and N more in Kumiban". There is no AI behind this:
it matches those words.

**It only shows what you can see.** Every reply is built for you from the boards you can see in Kumiban, checked when
you ask, so a private board you aren't on never shows up, and neither does anything from it. If you belong to several
workspaces, replies come from the workspace you pressed **Connect Slack** in (connect again from another workspace to
switch). With **Minimal email content** on there, replies list card ids and decision numbers without titles.

Kumiban keeps what you write only until it has replied: the text is cleared then, and the record of the message is
gone after a day. Replies are limited to 20 every 10 minutes per person.

### How replies are sent

Slack's event is stored and acknowledged at once; a background job sends the reply, under every `JOBS_DRIVER`
(`docs/self-hosting.md` "Background jobs"): inline, the web process replies straight away; with the worker, the worker
replies within a few seconds; with Inngest, the `slack-message` function does (group `notify`). Slack retries an event
it thinks was missed; each event is answered once.

## Workspace channels

Owners and admins open **Settings › Slack** (members and guests don't see the tab, and the server refuses them).

- **Not connected:** **Connect Slack** sends you to Slack to pick the Slack workspace and allow the app, then back to the tab. One Slack workspace per Kumiban workspace.
- **Connected:** the Slack workspace's name, who connected it and when, and **Disconnect** (it asks first). Disconnecting forgets the channels set up here. People's own DMs keep working. The Slack app stays installed in Slack until you remove it there, unless nothing else in Kumiban uses it, in which case Kumiban revokes its token.
- **Channels:** one row per channel, with the board it takes events from (or **All boards**) and how many events. **Add channel** opens a form with:
  - **Board:** any shared board, or All boards.
  - **Channel:** Slack's public channels, a page at a time (**Load more channels**). The app doesn't have to be in the channel first.
  - **Post these events:** the same events as webhooks, apart from chat messages (chat stays between a person and their agent): a question asked, a question answered, card created, card moved, comment added, question passed on, question withdrawn, question handed to another session, card assigned. Since 1.14.0 a channel can also take **a decision gets a comment** (`decision.commented`). That one is for channels only: webhooks don't offer it.
  Click a row to change it or **Delete channel** (it asks first). A board posts to a channel once.

### What gets posted

- Posts are short: the card or decision title is the link back to Kumiban, with no separate Open button (1.14.1). A new question and an answer use the same layout as the DMs, except that a new question names the person it waits on ("… is waiting on Ana Ruiz") instead of "you" (1.14.1); a comment, on a card or on a decision, uses the comment layout with the comment's text; the other events say what happened, where, and by whom.
- If the workspace's **Minimal email content** setting is on, posts say only what kind of event it was, with the card or decision id and a link.
- **Private boards never post**, whatever the mapping says. A board you make private stops posting at once, including posts already waiting to be sent. You can't map a private board.
- Text written by people and agents is escaped: it can't format the post, and `@channel`, `@here` and `@name` don't notify anyone.
- Posts are sent in the background by the `slack-channels` job (part of the `notify` group), under every `JOBS_DRIVER`: the web process's timers, the worker, or Inngest. See `docs/self-hosting.md`.

### Troubleshooting

- **A channel shows as Broken in red.** Slack refused it for good, and the row says why:
  - "The channel was deleted, or Kumiban can't see it."
  - "The channel was archived."
  - "This channel doesn't let apps post."
  - "Slack disconnected the Kumiban app. Connect Slack again." (the app was removed or its token revoked)
  - "The Kumiban app is missing a permission. Connect Slack again." (add the scopes above to the app, then connect again)
  Nothing posts to a broken channel. Fix the cause, then open the row and save it (or connect Slack again); Kumiban checks the channel and starts posting again. Each broken channel is in the audit log.
- **Posts arrive late.** Slack limits how fast an app may post. Kumiban waits as long as Slack asks and tries again; when Slack is down it retries with growing gaps, like webhooks, then gives up on that post.
- **"Couldn't connect Slack" after coming back from Slack.** The person who started connecting must come back signed in as themselves and still be an owner or admin, within 10 minutes.
- **"Slack isn't set up on this server".** One of the four variables is missing.
