// SPDX-License-Identifier: FSL-1.1-MIT
// Trello boards (SPEC "Import from Trello"): reading a board export (the same JSON the Trello API returns for a board)
// into a small normalised shape, the summaries the import dialog shows, and the Trello API behind an interface
// (TrelloApi) so tests use FakeTrello and never reach Trello.
import { z } from "zod";

export interface TMember { id: string; name: string; username: string; email: string | null }
export interface TLabel { id: string; name: string; color: string }
export interface TList { id: string; name: string; closed: boolean; pos: number }
export interface TAttachment { id: string; name: string; url: string; bytes: number | null; mime: string | null; isUpload: boolean }
export interface TCard {
  id: string; name: string; desc: string; closed: boolean; listId: string; labelIds: string[]; memberIds: string[]; pos: number;
  due: string | null; dueComplete: boolean; url: string; attachments: TAttachment[]; custom: { name: string; value: string }[]; powerUpData: boolean;
}
export interface TChecklist { id: string; cardId: string; name: string; pos: number; items: { name: string; done: boolean; pos: number }[] }
export interface TComment { cardId: string; memberId: string | null; name: string; text: string; date: string }
export interface TBoard { id: string; name: string; color: string; url: string; lists: TList[]; cards: TCard[]; labels: TLabel[]; checklists: TChecklist[]; members: TMember[]; comments: TComment[]; powerUpData: boolean }

export class NotTrello extends Error {}
export class TrelloAuthError extends Error {}

// Trello's named colours, as hex (board backgrounds and label colours)
const BG: Record<string, string> = { blue: "#0079BF", orange: "#D29034", green: "#519839", red: "#B04632", purple: "#89609E", pink: "#CD5A91", lime: "#4BBF6B", sky: "#00AECC", grey: "#838C91" };
const LABEL: Record<string, string> = { green: "#1F845A", yellow: "#B38600", orange: "#C25100", red: "#C9372C", purple: "#6E5DC6", blue: "#0C66E4", sky: "#227D9B", lime: "#5B7F24", pink: "#AE4787", black: "#626F86" };
const LABEL_NAME: Record<string, string> = { green: "Green", yellow: "Yellow", orange: "Orange", red: "Red", purple: "Purple", blue: "Blue", sky: "Sky", lime: "Lime", pink: "Pink", black: "Black" };
const HEX = /^#[0-9A-Fa-f]{6}$/;

const str = z.string().catch("");
const num = z.number().catch(0);
const bool = z.boolean().catch(false);
const arr = <T extends z.ZodType>(t: T) => z.array(z.unknown()).catch([]).transform((xs) => xs.flatMap((x) => { const r = t.safeParse(x); return r.success ? [r.data as z.infer<T>] : []; }));
const idStr = z.string().min(1).max(64);
const shape = z.object({
  id: idStr, name: z.string(), url: str, shortUrl: str,
  prefs: z.object({ backgroundColor: z.string().nullable().catch(null), background: z.string().nullable().catch(null) }).partial().catch({}),
  lists: z.array(z.unknown()), cards: z.array(z.unknown()),
});
const list = z.object({ id: idStr, name: str, closed: bool, pos: num });
const label = z.object({ id: idStr, name: z.string().nullable().catch(""), color: z.string().nullable().catch(null) });
const member = z.object({ id: idStr, fullName: str, username: str, email: z.string().nullable().catch(null) });
const attachment = z.object({ id: idStr, name: str, url: str, bytes: z.number().nullable().catch(null), mimeType: z.string().nullable().catch(null), isUpload: bool });
const customField = z.object({ id: idStr, name: str, type: str, options: arr(z.object({ id: idStr, value: z.object({ text: str }).catch({ text: "" }) })) });
const fieldItem = z.object({ idCustomField: str, idValue: z.string().nullable().catch(null), value: z.record(z.string(), z.unknown()).nullable().catch(null) });
const card = z.object({
  id: idStr, name: str, desc: str, closed: bool, idList: str, idLabels: arr(z.string()), idMembers: arr(z.string()), pos: num,
  due: z.string().nullable().catch(null), dueComplete: bool, url: str, shortUrl: str, attachments: arr(attachment), customFieldItems: arr(fieldItem),
  pluginData: z.array(z.unknown()).catch([]),
});
const checklist = z.object({ id: idStr, idCard: str, name: str, pos: num, checkItems: arr(z.object({ name: str, state: str, pos: num })) });
const action = z.object({
  type: z.literal("commentCard"), date: str, idMemberCreator: z.string().nullable().catch(null),
  data: z.object({ text: str, card: z.object({ id: str }) }),
  memberCreator: z.object({ fullName: str, username: str }).partial().catch({}),
});

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const clean = (s: string) => s.replace(/\u0000/g, ""); // Postgres text can't hold NUL

function fieldValue(f: z.infer<typeof customField> | undefined, it: z.infer<typeof fieldItem>): string {
  if (!f) return "";
  if (it.idValue) return f.options.find((o) => o.id === it.idValue)?.value.text ?? "";
  const v = it.value ?? {};
  if (typeof v.checked === "string") return v.checked === "true" ? "Yes" : "";
  if (typeof v.date === "string") return v.date.slice(0, 10);
  if (typeof v.number === "string") return v.number;
  return typeof v.text === "string" ? v.text : "";
}

// a Trello board (export or API) → TBoard; NotTrello when it isn't one
export function parseBoard(raw: unknown): TBoard {
  const b = shape.safeParse(raw);
  if (!b.success) throw new NotTrello("not a Trello board");
  const r = raw as Record<string, unknown>;
  const fields = arr(customField).parse(r.customFields);
  const named = b.data.prefs.background ? BG[b.data.prefs.background] : undefined;
  const color = b.data.prefs.backgroundColor && HEX.test(b.data.prefs.backgroundColor) ? b.data.prefs.backgroundColor.toUpperCase() : named ?? "#3343B8";
  const lists = arr(list).parse(b.data.lists).map((l) => ({ id: l.id, name: clip(clean(l.name), 120) || "Untitled list", closed: l.closed, pos: l.pos }));
  const cards: TCard[] = arr(card).parse(b.data.cards).map((k) => ({
    id: k.id, name: clip(clean(k.name), 500) || "Untitled card", desc: clip(clean(k.desc), 50000), closed: k.closed, listId: k.idList,
    labelIds: k.idLabels, memberIds: k.idMembers, pos: k.pos, due: k.due && !Number.isNaN(Date.parse(k.due)) ? new Date(k.due).toISOString().slice(0, 10) : null,
    dueComplete: k.dueComplete, url: k.shortUrl || k.url,
    attachments: k.attachments.map((a) => ({ id: a.id, name: clip(clean(a.name), 255) || "file", url: a.url, bytes: a.bytes, mime: a.mimeType, isUpload: a.isUpload })),
    custom: k.customFieldItems.map((it) => { const f = fields.find((x) => x.id === it.idCustomField); return { name: clean(f?.name ?? ""), value: clean(fieldValue(f, it)) }; }).filter((x) => x.name && x.value),
    powerUpData: k.pluginData.length > 0,
  }));
  const labels = arr(label).parse(r.labels).map((l) => ({ id: l.id, name: clip(clean(l.name ?? ""), 60) || LABEL_NAME[(l.color ?? "").replace(/_(dark|light)$/, "")] || "Label", color: LABEL[(l.color ?? "").replace(/_(dark|light)$/, "")] ?? "#626F86" }));
  const checklists = arr(checklist).parse(r.checklists).map((c) => ({ id: c.id, cardId: c.idCard, name: clip(clean(c.name), 200) || "Checklist", pos: c.pos, items: c.checkItems.map((i) => ({ name: clip(clean(i.name), 1000) || "Item", done: i.state === "complete", pos: i.pos })) }));
  const members = arr(member).parse(r.members).map((m) => ({ id: m.id, name: clip(clean(m.fullName || m.username), 120) || "Trello member", username: m.username, email: m.email && /^[^\s@]+@[^\s@]+$/.test(m.email) ? m.email.toLowerCase() : null }));
  const comments = arr(action).parse(r.actions).map((a) => ({ cardId: a.data.card.id, memberId: a.idMemberCreator, name: clip(clean(a.memberCreator.fullName || a.memberCreator.username || members.find((m) => m.id === a.idMemberCreator)?.name || "Trello member"), 120), text: clip(clean(a.data.text), 20000), date: a.date }))
    .filter((c) => c.text && !Number.isNaN(Date.parse(c.date)));
  const pluginData = Array.isArray(r.pluginData) && r.pluginData.length > 0;
  return { id: b.data.id, name: clip(clean(b.data.name), 80) || "Trello board", color, url: b.data.shortUrl || b.data.url, lists, cards, labels, checklists, members, comments, powerUpData: pluginData || cards.some((k) => k.powerUpData) };
}

// what the Boards and Preview steps show for one board (open cards; archived ones counted apart)
export function summarise(b: TBoard) {
  const open = new Set(b.lists.filter((l) => !l.closed).map((l) => l.id));
  const live = b.cards.filter((k) => !k.closed && open.has(k.listId));
  const liveIds = new Set(live.map((k) => k.id));
  return {
    trelloId: b.id, name: b.name, color: b.color,
    lists: b.lists.filter((l) => !l.closed).sort((x, y) => x.pos - y.pos).map((l) => l.name),
    cards: live.length, archivedCards: b.cards.length - live.length, members: b.members.length, labels: b.labels.length,
    checklists: b.checklists.filter((c) => liveIds.has(c.cardId)).length, due: live.filter((k) => k.due).length,
    attachments: live.reduce((n, k) => n + k.attachments.length, 0), comments: b.comments.filter((c) => liveIds.has(c.cardId)).length,
  };
}

/* ---------- the Trello API (Connect Trello): read-only token from the browser sign-in ---------- */
// Every call names the Trello API key: the workspace's own, else this server's TRELLO_API_KEY (1.17.0, trelloKeyFor in
// src/server/imports/trello-key.ts). The token belongs to the key it was made with.
export interface TrelloBoardRef { id: string; name: string; color: string; lists: number; cards: number; members: number }
export interface TrelloApi {
  // the open boards this token can read
  boards(key: string, token: string): Promise<TrelloBoardRef[]>;
  // one board with its lists, cards, labels, checklists, members, custom fields and comments (the export's shape)
  board(key: string, token: string, id: string): Promise<unknown>;
  // an uploaded attachment's bytes, or null when it can't be fetched within maxBytes
  download(key: string, token: string, url: string, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string } | null>;
  // saving a workspace's key: false when Trello says it isn't a key it knows; throws when Trello doesn't answer
  checkKey(key: string): Promise<boolean>;
}

export const authorizeUrl = (apiKey: string, appUrl: string) =>
  `https://trello.com/1/authorize?${new URLSearchParams({ expiration: "1day", name: "Kumiban", scope: "read", response_type: "token", key: apiKey, callback_method: "fragment", return_url: `${appUrl}/app/import` })}`;

// only Trello's own hosts ever get the token
export const trelloHost = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && (x.hostname === "trello.com" || x.hostname.endsWith(".trello.com")); } catch { return false; } };

export function httpTrello(fetchImpl: typeof fetch = fetch): TrelloApi {
  const call = async (apiKey: string, token: string, p: string, q: Record<string, string> = {}) => {
    const r = await fetchImpl(`https://api.trello.com/1/${p}?${new URLSearchParams({ ...q, key: apiKey, token })}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30e3) });
    if (r.status === 401 || r.status === 403) throw new TrelloAuthError("Trello refused the token");
    if (!r.ok) throw new Error(`Trello answered ${r.status}`);
    return r.json() as Promise<unknown>;
  };
  return {
    async boards(apiKey, token) {
      // members/{id}/boards documents nested lists but not cards (a nested cards param comes back empty), so open cards
      // are counted with Trello's batch call, 10 boards a call, 3 calls at a time
      const rows = await call(apiKey, token, "members/me/boards", { filter: "open", fields: "name,prefs", lists: "open", list_fields: "id", members: "all", member_fields: "id" });
      const out = (Array.isArray(rows) ? rows : []).flatMap((x) => {
        const b = x as { id?: string; name?: string; prefs?: { backgroundColor?: string; background?: string }; lists?: unknown[]; members?: unknown[] };
        if (typeof b.id !== "string" || typeof b.name !== "string") return [];
        const bg = b.prefs?.backgroundColor;
        return [{ id: b.id, name: b.name, color: bg && HEX.test(bg) ? bg.toUpperCase() : BG[b.prefs?.background ?? ""] ?? "#3343B8", lists: b.lists?.length ?? 0, cards: 0, members: b.members?.length ?? 0 }];
      });
      const groups = Array.from({ length: Math.ceil(out.length / 10) }, (_, i) => out.slice(i * 10, i * 10 + 10));
      let stop = false; // after a failed count (busy, down) the rest aren't asked for; those boards show 0 cards
      const count = async (g: TrelloBoardRef[]) => {
        if (stop) return;
        const res = await call(apiKey, token, "batch", { urls: g.map((b) => `/boards/${encodeURIComponent(b.id)}/cards/open?fields=id`).join(",") })
          .catch((e: unknown) => { if (e instanceof TrelloAuthError) throw e; stop = true; return null; });
        if (!Array.isArray(res)) return;
        g.forEach((b, i) => { const ok = (res[i] as Record<string, unknown> | undefined)?.["200"]; if (Array.isArray(ok)) b.cards = ok.length; });
      };
      for (let i = 0; i < groups.length; i += 3) await Promise.all(groups.slice(i, i + 3).map(count));
      return out;
    },
    board(apiKey, token, id) {
      return call(apiKey, token, `boards/${encodeURIComponent(id)}`, {
        fields: "all", lists: "all", labels: "all", labels_limit: "1000", cards: "all", card_attachments: "true", card_customFieldItems: "true", card_pluginData: "true",
        checklists: "all", members: "all", member_fields: "fullName,username", customFields: "true", pluginData: "true", actions: "commentCard", actions_limit: "1000",
      });
    },
    async download(apiKey, token, url, maxBytes) {
      if (!trelloHost(url)) return null;
      const r = await fetchImpl(url, { headers: { authorization: `OAuth oauth_consumer_key="${apiKey}", oauth_token="${token}"` }, redirect: "error", signal: AbortSignal.timeout(60e3) });
      if (!r.ok || !r.body) return null;
      if (Number(r.headers.get("content-length") || 0) > maxBytes) { await r.body.cancel(); return null; }
      const chunks: Uint8Array[] = [];
      let n = 0;
      for await (const ch of r.body as unknown as AsyncIterable<Uint8Array>) { n += ch.byteLength; if (n > maxBytes) return null; chunks.push(ch); }
      return { bytes: Buffer.concat(chunks), mime: (r.headers.get("content-type") || "application/octet-stream").split(";")[0]!.trim() };
    },
    // one call with the key and no token: Trello answers "invalid key" (401) for a key it doesn't know, and asks for a
    // token for a real one
    async checkKey(apiKey) {
      const r = await fetchImpl(`https://api.trello.com/1/members/me?${new URLSearchParams({ key: apiKey })}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15e3) });
      if (r.status >= 500 || r.status === 429) throw new Error(`Trello answered ${r.status}`); // busy or down: not an answer about the key
      const text = r.ok ? "" : await r.text().catch(() => "");
      return !/invalid key/i.test(text);
    },
  };
}

// tests: boards keyed by id, attachment bytes keyed by URL; token "bad" is refused; keys in `refused` aren't keys
// Trello knows, and `down` makes the key check throw. `keys` records the API key each call used.
export class FakeTrello implements TrelloApi {
  boardsById = new Map<string, unknown>();
  files = new Map<string, { bytes: Uint8Array; mime: string }>();
  calls: string[] = [];
  keys: string[] = [];
  refused = new Set<string>();
  down = false;
  async checkKey(key: string) {
    this.calls.push(`checkKey:${key.slice(-4)}`);
    if (this.down) throw new Error("Trello answered 503");
    return !this.refused.has(key);
  }
  async boards(key: string, token: string) {
    this.keys.push(key);
    this.calls.push(`boards:${token}`);
    if (token === "bad") throw new TrelloAuthError("refused");
    return [...this.boardsById.values()].map((raw) => { const b = parseBoard(raw), s = summarise(b); return { id: b.id, name: b.name, color: b.color, lists: s.lists.length, cards: s.cards, members: s.members }; });
  }
  async board(key: string, token: string, id: string) {
    this.keys.push(key);
    this.calls.push(`board:${id}`);
    if (token === "bad") throw new TrelloAuthError("refused");
    const b = this.boardsById.get(id);
    if (!b) throw new Error("Trello answered 404");
    return b;
  }
  async download(key: string, _token: string, url: string, maxBytes: number) {
    this.keys.push(key);
    this.calls.push(`download:${url}`);
    const f = this.files.get(url);
    return f && f.bytes.byteLength <= maxBytes ? f : null;
  }
}
