# Webhooks

Kumiban can send a signed `POST` to your own server when something changes in a workspace. The workspace owner and admins
manage them in **Settings › Workspace › Webhooks**: add an endpoint URL (https only), pick the events, copy the signing
secret (shown once; **Roll secret** makes a new one), send a test event (`webhook.test`), turn an endpoint off and on, and
see and resend its 20 most recent deliveries.

## Events

| Event | When |
| --- | --- |
| `decision.created` | an agent or a person asks a decision |
| `decision.answered` | a person answers it |
| `card.created` | a card is created (also copies) |
| `card.moved` | a card moves to another list or board |
| `comment.created` | a person or an agent comments on a card (`card_id`, `comment_id`, `board_id`, `actor`; ids only, never the text) |
| `message.created` | a chat message between a person and an agent (ids only, never the text) |
| `decision.reassigned` | a person passes a decision to someone else (1.10.1) |
| `decision.withdrawn` | a decision is withdrawn: by a person, once their Undo window has passed; by the asking agent, at once (1.10.1) |
| `decision.handed` | a decision is handed to another agent (1.10.1; not when it moves between sessions of one agent) |
| `card.assigned` | a card's owner is set to a person or changes (1.10.1) |

The four 1.10.1 events are opt-in: an endpoint gets only the events it lists, so endpoints made earlier hear none of
them until someone ticks them.

The decision events (`decision.created`, `decision.answered`, `decision.reassigned`, `decision.withdrawn`,
`decision.handed`) carry `{decision, card, board, actor}`, where `decision` is `{id, title, status, from, to_user_id,
options, answer, url}`. After a reassign, `to_user_id` is the person it waits on now; `decision.handed` adds
`from_agent_id` (the agent that had it) and `decision.from` is the agent that has it now. The card events carry
`{card, board, actor, change}`; `card.assigned` adds `owner_user_id` (`change` is `card_owner`).

Endpoints added before 1.4.0 may also have `card.updated` (a card's title, description, due date, priority, owner,
labels, done or archived state changes). It is no longer offered for new endpoints; those endpoints got
`comment.created` added when they were upgraded, so they still hear comments.

Events never come from **private boards**: a workspace webhook would otherwise show them to admins who aren't on them.

## Payload and headers

```http
POST /your/endpoint
Content-Type: application/json
User-Agent: Kumiban-Webhooks/1
X-Kumiban-Event: card.created
X-Kumiban-Delivery: 6f1c…            (the same id on every retry of one delivery)
X-Kumiban-Signature: t=1765283400,v1=5d41402abc4b2a76b9719d911017c592…

{"id":"6f1c…","event":"card.created","workspace_id":"…","created_at":"2026-12-09T12:30:00.000Z",
 "data":{"card":{"id":"…","ref":"PAY-142","title":"…","done":false,"archived":false,"due_date":null,"priority":"none",
 "list":{"id":"…","name":"Doing"},"url":"https://kumiban.example.com/w/acme/b/PAY/payments?card=PAY-12"},"board":{"id":"…","name":"Payments"},
 "actor":{"type":"agent","id":"…"},"change":"card_created"}}
```

## Verifying the signature

`v1` is the hex HMAC-SHA256 of `"<t>.<raw body>"` with the endpoint's secret. Recompute it over the raw body (before
parsing JSON), compare in constant time, and refuse timestamps more than five minutes old. For 24 hours after **Roll
secret** the header carries two `v1=` values (new secret first, then the old one); accept the delivery if any matches:

```js
import crypto from "node:crypto";
function verify(secret, header, rawBody) {
  const parts = header.split(",").map((p) => p.split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (Math.abs(Date.now() / 1000 - t) > 300) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  return parts.some(([k, v]) => k === "v1" && v?.length === 64 && crypto.timingSafeEqual(want, Buffer.from(v, "hex")));
}
```

A test event (Settings › **Send a test event**) has `"event": "webhook.test"`. It is sent even while the endpoint is off,
tried once, and a failed test doesn't count towards turning the endpoint off.

## Retries and turning off

Reply with any `2xx` within 10 seconds. Anything else (or a timeout) is retried after 1 min, 5 min, 30 min, 2 h, 6 h and
15 h, then given up. When every delivery to an endpoint has failed for 3 days (counted from the first failure after its
last success) it is turned off, shows why in Settings, and the audit log records it; a success resets the clock, and
turning it on again starts afresh. Redirects are not followed.

## Private addresses

Webhooks can't point at loopback, private, link-local or other internal addresses (checked when you save the URL, and
again by resolving the host name before every send). If you self-host and your receiver is on the same private network,
set `WEBHOOKS_ALLOW_PRIVATE=true` (this also allows plain `http://` URLs).
