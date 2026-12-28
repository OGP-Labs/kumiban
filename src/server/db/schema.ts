// SPDX-License-Identifier: FSL-1.1-MIT
// Postgres schema (SPEC §4). Milestone 1 (Foundation): accounts, sessions, email tokens, workspaces, members,
// invitations, plus boards, board members, lists and labels (canSee needs boards; onboarding creates a starter board).
// Milestone 2: cards, card labels, board stars and views, activity events. Milestone 3: checklists, items, attachments,
// comments. Milestone 4: agents, their tokens and sessions, OAuth sign-in by address, idempotency keys. Milestone 5: decisions,
// their threads, read state and views, and notifications. Milestone 6: chat messages between people and agents.
// Notifications out: per-person email and Slack settings, Slack installations and links, unsubscribe tokens; 1.12.0: each
// workspace's Slack connection, its channel mappings and their posts.
// Import from Trello: import jobs, the Trello board id on imported boards, the Trello author name on imported comments.
// Hardening: shared rate-limit windows, per-agent request metrics, scheduled job runs.
// Close-out: outgoing webhooks per workspace and their deliveries; agent pictures.
import { sql } from "drizzle-orm";
import type { Workflow } from "../../shared/workflow.ts";
import { pgTable, uuid, text, timestamp, integer, bigint, bigserial, boolean, doublePrecision, jsonb, pgEnum, primaryKey, uniqueIndex, index, date, check } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { MEMORY_TYPES } from "../../shared/memory.ts";
import type { MemoryType } from "../../shared/memory.ts";

const id = () => uuid("id").primaryKey().defaultRandom();
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const roleEnum = pgEnum("workspace_role", ["owner", "admin", "member", "guest"]);
export const tokenKindEnum = pgEnum("email_token_kind", ["verify", "reset"]);
export const planEnum = pgEnum("plan", ["free", "pro"]);
export const billingStatusEnum = pgEnum("billing_status", ["active", "past_due", "canceling"]); // 1.19.0 (SPEC §6b States)
export const visibilityEnum = pgEnum("board_visibility", ["workspace", "private"]);
export const actorEnum = pgEnum("actor_type", ["user", "agent", "system"]);
export const priorityEnum = pgEnum("card_priority", ["none", "low", "high", "urgent"]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull(), // stored lower-case
  name: text("name").notNull(),
  initials: text("initials").notNull(),
  avatarColor: text("avatar_color").notNull(),
  theme: text("theme").notNull().default("system"),
  // first-run tips this person closed (SPEC "First-run tips"); kept on the account so they follow the person
  tipsDismissed: jsonb("tips_dismissed").$type<string[]>().notNull().default([]),
  // v1.3.0: the person's one IANA zone, from the browser or Settings › Account. Agents write times for this person in
  // it; active hours and the times in emails and Slack use it too (null = UTC there).
  timeZone: text("time_zone"),
  passwordHash: text("password_hash"), // argon2id; null for Google-only accounts
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  googleSub: text("google_sub"),
  // Settings › Account › Delete account: the row stays (cards and comments keep their author, shown as "Deleted user");
  // email, name, password and Google are cleared, sessions and agents are gone
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("users_email_key").on(t.email), uniqueIndex("users_google_sub_key").on(t.googleSub)]);

// The cookie holds a random token; the row's id is its SHA-256, so a database leak can't sign anyone in.
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: created(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  // 1.25.0: the last time this session had Kumiban visible (POST /api/me/present, at most every 30 s); no push while
  // the person was present on any session within the last 2 minutes (SPEC §6.4 "Push")
  presentAt: timestamp("present_at", { withTimezone: true }),
  ip: text("ip"),
  userAgent: text("user_agent"),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

// 1.25.0: browser push subscriptions (SPEC §6.4 "Push"), per person across workspaces. endpoint is the push service
// address the browser gave (an allowlisted push service host only); p256dh and auth are the browser's public key and
// secret for encrypting to it. failures: in a row; at 5 the device is turned off (disabled_at).
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  label: text("label").notNull().default(""),
  createdAt: created(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  failures: integer("failures").notNull().default(0),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
}, (t) => [uniqueIndex("push_subscriptions_endpoint_key").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)]);

export const emailTokens = pgTable("email_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: tokenKindEnum("kind").notNull(),
  tokenHash: text("token_hash").notNull(),
  email: text("email").notNull(), // the address the link was sent to (verify after an email change)
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [uniqueIndex("email_tokens_hash_key").on(t.tokenHash)]);

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(), // the short name in /w/<slug>/… links (1.3.0); unique on the instance
  color: text("color").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  // billing fields exist now and stay unused while BILLING_ENABLED=false (CHANGELOG build instructions)
  plan: planEnum("plan").notNull().default("free"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  billingInterval: text("billing_interval"),
  seats: integer("seats").notNull().default(0),
  // 1.19.0 (SPEC §6b Data): written only by Stripe's webhooks (src/server/billing.ts), never by the client
  billingStatus: billingStatusEnum("billing_status"),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  graceEnd: timestamp("grace_end", { withTimezone: true }),
  pendingInterval: text("pending_interval"),
  billingEmail: text("billing_email"),
  editableBoardIds: uuid("editable_board_ids").array(), // the 3 boards that stay editable on Free; null = the first 3 in board order
  decisionsOnly: boolean("decisions_only").notNull().default(false), // onboarding "Decisions only for now"
  startPage: text("start_page").$type<"home" | "decisions">().notNull().default("home"), // Settings › Layout "Open the workspace on"
  minimalEmail: boolean("minimal_email").notNull().default(false), // Data and privacy › Minimal email content, for everyone
  decisionSeq: integer("decision_seq").notNull().default(0), // the last decision number handed out here (D-12, 1.2.0)
  // 1.17.0: the workspace's own Trello API key for Connect Trello, sealed with the key derived from ENCRYPTION_KEY (AES-256-GCM,
  // "v2.<iv>.<tag>.<data>"). The API never returns it: only its last 4 characters, who added it and when.
  trelloKeyEnc: text("trello_key_enc"),
  trelloKeyLast4: text("trello_key_last4"),
  trelloKeyBy: uuid("trello_key_by").references(() => users.id, { onDelete: "set null" }),
  trelloKeyAt: timestamp("trello_key_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
});

// a workspace's earlier short names (1.3.0): old /w/<slug>/… links keep working, and nobody else can take them
export const workspaceSlugAliases = pgTable("workspace_slug_aliases", {
  slug: text("slug").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: created(),
}, (t) => [index("workspace_slug_aliases_ws_idx").on(t.workspaceId)]);

export const workspaceMembers = pgTable("workspace_members", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: roleEnum("role").notNull(),
  title: text("title"), // the job role picked in onboarding ("Developer", "Designer", "Product manager"…)
  minimalEmail: boolean("minimal_email").notNull().default(false), // Settings › Notifications › Minimal email content, just for this person here
  createdAt: created(),
}, (t) => [
  primaryKey({ columns: [t.workspaceId, t.userId] }),
  uniqueIndex("workspace_one_owner").on(t.workspaceId).where(sql`${t.role} = 'owner'`),
  index("workspace_members_user_idx").on(t.userId),
]);

export const invitations = pgTable("invitations", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: roleEnum("role").notNull(),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "cascade" }),
  invitedBy: uuid("invited_by").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  // the one reminder (3 days after): its own link, so the first email's link keeps working
  remindedAt: timestamp("reminded_at", { withTimezone: true }),
  reminderTokenHash: text("reminder_token_hash"),
  createdAt: created(),
}, (t) => [uniqueIndex("invitations_hash_key").on(t.tokenHash), uniqueIndex("invitations_reminder_hash_key").on(t.reminderTokenHash), index("invitations_ws_idx").on(t.workspaceId)]);

export const boards = pgTable("boards", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  description: text("description").notNull().default(""), // what the board is for (1.2.0): people, and agents with "Edit lists and labels"
  // Agent workflow (1.2.0): stage → list; null = inferred from list names (src/shared/workflow.ts), { on: false } = off
  workflow: jsonb("workflow").$type<Workflow>(),
  // 1.2.0: may agents adopt unpicked decisions of agents whose sessions are gone? same owner: on; others: off
  adoptSameOwner: boolean("adopt_same_owner").notNull().default(true),
  adoptOthers: boolean("adopt_others").notNull().default(false),
  cardSeq: integer("card_seq").notNull().default(0),
  color: text("color").notNull(),
  background: jsonb("background").$type<{ kind: "preset" | "image"; value: string } | null>(),
  visibility: visibilityEnum("visibility").notNull().default("workspace"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }), // soft delete: purged after 30 days
  position: text("position").notNull(),
  repo: text("repo"), // linked repository, "owner/name" lower-case: agent sessions in that repo work on this board
  trelloId: text("trello_id"), // set on boards imported from Trello: re-importing the same board asks before making a copy
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("boards_ws_repo_key").on(t.workspaceId, t.repo).where(sql`${t.repo} is not null`), index("boards_ws_trello_idx").on(t.workspaceId, t.trelloId).where(sql`${t.trelloId} is not null`), index("boards_ws_idx").on(t.workspaceId), index("boards_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`)]);

export const boardMembers = pgTable("board_members", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.boardId, t.userId] })]);

export const labels = pgTable("labels", {
  id: id(),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color").notNull(),
  position: text("position").notNull(),
  createdAt: created(),
}, (t) => [index("labels_board_idx").on(t.boardId)]);

export const lists = pgTable("lists", {
  id: id(),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: text("position").notNull(),
  wipLimit: integer("wip_limit"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }), // List menu › Delete list: undo restores it; purged after 30 days
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("lists_board_idx").on(t.boardId)]);

export const auditLog = pgTable("audit_log", {
  id: id(),
  workspaceId: uuid("workspace_id"),
  actorType: actorEnum("actor_type").notNull(),
  actorId: uuid("actor_id"),
  action: text("action").notNull(),
  target: text("target"),
  ip: text("ip"),
  createdAt: created(),
}, (t) => [index("audit_ws_idx").on(t.workspaceId)]);

// Milestone 2 (boards). A card's display id is board.prefix-number; numbers come from boards.card_seq (SPEC §4).
export const cards = pgTable("cards", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  listId: uuid("list_id").notNull().references(() => lists.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  dueDate: date("due_date"),
  priority: priorityEnum("priority").notNull().default("none"),
  done: boolean("done").notNull().default(false),
  position: text("position").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }), // soft delete: purged after 30 days
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("cards_board_number_key").on(t.boardId, t.number), index("cards_list_idx").on(t.listId), index("cards_ws_idx").on(t.workspaceId), index("cards_owner_idx").on(t.ownerId), index("cards_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`)]);

// the old board-number of a card that moved to another board and had to take a new number, so old links still resolve
export const cardAliases = pgTable("card_aliases", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.boardId, t.number] })]);

// a board's old card-id prefix after it moved to another workspace that already had that prefix (PAY → PAY2): old ids like PAY-142 still find the card there, after any board that has PAY now
export const boardPrefixAliases = pgTable("board_prefix_aliases", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  prefix: text("prefix").notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.boardId, t.prefix] }), index("board_prefix_aliases_ws_idx").on(t.workspaceId, t.prefix)]);

export const cardLabels = pgTable("card_labels", {
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  labelId: uuid("label_id").notNull().references(() => labels.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.cardId, t.labelId] }), index("card_labels_label_idx").on(t.labelId)]);

// per person (the prototype wrongly shares stars)
export const boardStars = pgTable("board_stars", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.boardId, t.userId] })]);

// 1.20.0: a board's notifications muted for one person (Board menu › Mute notifications); what is addressed to them
// still comes (src/server/decisions.ts notify, MUTE_KEEPS)
export const boardMutes = pgTable("board_mutes", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.boardId, t.userId] }), index("board_mutes_user_idx").on(t.userId)]);

export const boardViews = pgTable("board_views", {
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.boardId, t.userId] }), index("board_views_user_idx").on(t.userId, t.lastViewedAt)]);

// Search palette › Recent: what a person opened, per person and per workspace (never shared, never
// across workspaces); the newest 20 are kept, 8 shown. item_id is the board, card, decision or agent (a chat with it).
// "Listen for messages" (agents.listen_mode)
export const LISTEN_MODES = ["automatic", "ask", "off"] as const;
export type ListenMode = (typeof LISTEN_MODES)[number];
export const LISTEN_EVERY = [2, 5, 10, 30] as const;
export type RecentKind = "board" | "card" | "decision" | "chat";
export const recentItems = pgTable("recent_items", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<RecentKind>().notNull(),
  itemId: uuid("item_id").notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.workspaceId, t.kind, t.itemId] }), index("recent_items_user_idx").on(t.userId, t.workspaceId, t.openedAt)]);

// every state change on a board, with who made it (the Activity drawer reads these)
export const activityEvents = pgTable("activity_events", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  actorType: actorEnum("actor_type").notNull(),
  actorId: uuid("actor_id"),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("activity_board_idx").on(t.boardId, t.createdAt), index("activity_ws_idx").on(t.workspaceId), index("activity_card_idx").on(t.cardId)]);

// Milestone 3 (card detail). Every row carries workspace_id; deleted_at is soft delete for Undo (purged after 30 days).
export const checklists = pgTable("checklists", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  hideChecked: boolean("hide_checked").notNull().default(false),
  position: text("position").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("checklists_card_idx").on(t.cardId), index("checklists_ws_idx").on(t.workspaceId)]);

export const checklistItems = pgTable("checklist_items", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  checklistId: uuid("checklist_id").notNull().references(() => checklists.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  done: boolean("done").notNull().default(false),
  position: text("position").notNull(),
  blockedByDecisionId: uuid("blocked_by_decision_id").references(() => decisions.id, { onDelete: "set null" }), // "Waiting on a decision"
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("checklist_items_list_idx").on(t.checklistId), index("checklist_items_ws_idx").on(t.workspaceId)]);

// A file on a card, or a board's background photo (card_id null, purpose 'background'). The bytes live in object
// storage under storage_key; status stays 'pending' until the upload is confirmed (size checked against the limit).
export const attachments = pgTable("attachments", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  decisionId: uuid("decision_id"),
  dmMessageId: uuid("dm_message_id"),
  commentId: uuid("comment_id"), // a file attached to one comment (purpose 'comment'); null while staged in the comment box
  purpose: text("purpose").$type<"card" | "background" | "decision" | "chat" | "comment">().notNull().default("card"),
  uploaderType: actorEnum("uploader_type").notNull(),
  uploaderId: uuid("uploader_id"),
  uploaderSessionId: uuid("uploader_session_id"), // the agent session that uploaded it (1.2.1); no FK: sessions may be purged
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  storageKey: text("storage_key").notNull(),
  previewKey: text("preview_key"),
  status: text("status").$type<"pending" | "ready">().notNull().default("pending"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [index("attachments_card_idx").on(t.cardId), index("attachments_board_idx").on(t.boardId), index("attachments_ws_idx").on(t.workspaceId), index("attachments_comment_idx").on(t.commentId).where(sql`${t.commentId} is not null`)]);

export const comments = pgTable("comments", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  authorType: actorEnum("author_type").notNull(),
  authorId: uuid("author_id"),
  body: text("body").notNull(),
  // imported comments: source 'trello' (shown with a small "from Trello" note); author_name when no person here matched
  source: text("source").$type<"trello">(),
  authorName: text("author_name"),
  authorSessionId: uuid("author_session_id"), // the agent session that wrote it (1.2.1), shown as "Agent · <board>"
  createdAt: created(),
  editedAt: timestamp("edited_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [index("comments_card_idx").on(t.cardId, t.createdAt), index("comments_ws_idx").on(t.workspaceId)]);

// v1.3.0 (SPEC §5.6): external links on a card. https only; title and kind come from the URL alone (never
// fetched, src/shared/card-links.ts). added_by is a person or an agent, stored like a comment's author.
export const cardLinks = pgTable("card_links", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  addedByType: actorEnum("added_by_type").notNull(),
  addedById: uuid("added_by_id"),
  createdAt: created(),
}, (t) => [index("card_links_card_idx").on(t.cardId)]);

// Milestone 4 (agents, SPEC §3.3, §6). An agent belongs to one person (owner) in one workspace and never sees more
// than that person. auth 'token': a kbn_ token (agent_tokens); 'oauth': signed in by address (oauth_tokens).
export const agents = pgTable("agents", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  initials: text("initials").notNull(),
  client: text("client").notNull(), // claude_code, cursor, codex, vscode, windsurf, gemini, claude, chatgpt, mcp_other, rest
  auth: text("auth").$type<"token" | "oauth">().notNull(),
  status: text("status").$type<"pending" | "connected">().notNull().default("pending"),
  paused: boolean("paused").notNull().default(false),
  permCreate: boolean("perm_create").notNull().default(true),
  permMove: boolean("perm_move").notNull().default(true),
  permEdit: boolean("perm_edit").notNull().default(true),
  permPost: boolean("perm_post").notNull().default(true),
  permArchive: boolean("perm_archive").notNull().default(false),
  permLists: boolean("perm_lists").notNull().default(false), // "Edit lists and labels" (1.2.0). New agents get it on (1.8.1, set by every creation path); the column default stays false so older agents keep what they had
  instructions: text("instructions").notNull().default(""),
  boardScope: uuid("board_scope").array(), // null or empty = every board the owner can see
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  // "Working on …": explicit (set_working) or inferred from the last card it wrote to
  workingCardId: uuid("working_card_id").references(() => cards.id, { onDelete: "set null" }),
  workingNote: text("working_note"),
  workingAt: timestamp("working_at", { withTimezone: true }),
  workingSessionId: uuid("working_session_id"),
  // uploaded picture (SPEC 7.2 "Agent pictures"): a 128 px WebP in the file store; null shows the initials
  pictureKey: text("picture_key"),
  // the agent's own one-line progress note while it works on a chat reply (SPEC "Waiting for a slow reply")
  replyNote: text("reply_note"),
  replyNoteAt: timestamp("reply_note_at", { withTimezone: true }),
  // the provider's daily spending limit stopped it (report_limit): capped until cap_resets_at (else 24 h
  // after capped_at), or until its next other call
  cappedAt: timestamp("capped_at", { withTimezone: true }),
  capResetsAt: timestamp("cap_resets_at", { withTimezone: true }),
  capNote: text("cap_note"),
  // removed but still inside the undo window (src/server/removals.ts): hidden everywhere, deleted when the window ends
  removedAt: timestamp("removed_at", { withTimezone: true }),
  // "Listen for messages" (its owner's setting): whether a session starts a recurring inbox check by itself, asks its user
  // first, or doesn't; and how often, in minutes (2, 5, 10 or 30). hello returns it.
  listenMode: text("listen_mode").$type<ListenMode>().notNull().default("automatic"),
  listenEvery: integer("listen_every").notNull().default(5),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("agents_ws_idx").on(t.workspaceId), index("agents_owner_idx").on(t.ownerId)]);

export const agentTokens = pgTable("agent_tokens", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(), // SHA-256 of the token; the token itself is shown once
  last4: text("last4").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [uniqueIndex("agent_tokens_hash_key").on(t.tokenHash), index("agent_tokens_agent_idx").on(t.agentId)]);

export const cardAgents = pgTable("card_agents", {
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.cardId, t.agentId] }), index("card_agents_agent_idx").on(t.agentId)]);

// people on a card besides its owner (1.2.1, like Trello members): they get the owner's card notifications
export const cardPeople = pgTable("card_people", {
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: created(),
  createdBy: uuid("created_by"), // the person who added them; null when an agent or an import did
}, (t) => [primaryKey({ columns: [t.cardId, t.userId] }), index("card_people_user_idx").on(t.userId), index("card_people_ws_idx").on(t.workspaceId)]);

// MCP sign-in (OAuth 2.1, dynamic client registration, PKCE). Public clients only: no client secrets.
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: created(),
});

// a pending sign-in ('request', 10 min) or an authorization code ('code', 5 min); the id is the SHA-256 of the secret
export const oauthGrants = pgTable("oauth_grants", {
  id: text("id").primaryKey(),
  kind: text("kind").$type<"request" | "code">().notNull(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: created(),
}, (t) => [index("oauth_grants_exp_idx").on(t.expiresAt)]);

// access (24 h) and refresh (90 days, rotated on use) tokens, hashed
export const oauthTokens = pgTable("oauth_tokens", {
  id: text("id").primaryKey(),
  kind: text("kind").$type<"access" | "refresh">().notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  // one sign-in: every access and refresh token issued from the same authorization code
  family: text("family"),
  // a refresh token that was exchanged; presenting it again revokes the whole family
  usedAt: timestamp("used_at", { withTimezone: true }),
  // 1.3.0: the one second exchange allowed within the reuse grace (two sessions refreshing at once); a third revokes
  graceUsedAt: timestamp("grace_used_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: created(),
}, (t) => [index("oauth_tokens_agent_idx").on(t.agentId), index("oauth_tokens_exp_idx").on(t.expiresAt), index("oauth_tokens_family_idx").on(t.family)]);

// one run of a client in one repository (SPEC "Sessions, repositories and boards")
export const agentSessions = pgTable("agent_sessions", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  mcpSessionId: text("mcp_session_id").notNull(), // the Mcp-Session-Id, or "<agent>:<repo>" for clients that send none
  repo: text("repo"),
  branch: text("branch"),
  task: text("task"),
  cwd: text("cwd"),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "set null" }),
  boardFrom: text("board_from").$type<"repo" | "picked" | "working">(), // 1.21.5: "working" = set_working; "inferred" (card writes) cleared by 0054
  client: text("client"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  // v1.3.0 statuses: the last read_messages call (Listening) and the last other tool call (Working). last_seen_at
  // can't tell them apart: the GET stream's ping bumps it. closed_by: 'client' (MCP DELETE) for the Ended hint.
  listenedAt: timestamp("listened_at", { withTimezone: true }),
  workedAt: timestamp("worked_at", { withTimezone: true }),
  closedBy: text("closed_by").$type<"client" | "resumed">(),
  // when an MCP GET stream last opened for it: such a session ends 10 minutes after its stream closes and its last call
  // (its open stream's pings keep last_seen_at fresh); sessions that never held a stream end after 2 hours
  streamedAt: timestamp("streamed_at", { withTimezone: true }),
  // tool calls in this session, for read_messages' "No card yet" note
  calls: integer("calls").notNull().default(0),
  // 1.5.0 (SPEC §6.2 hello): "channel" | "monitor" set by the Kumiban bridge, which wakes the session; such a
  // session counts as checking while its MCP stream is open (stream_seen_at: stream opened or pinged; null once closed)
  push: text("push").$type<"channel" | "monitor">(),
  streamSeenAt: timestamp("stream_seen_at", { withTimezone: true }),
  // 1.25.1 (SPEC §6.2 hello): the Kumiban plugin's version, sent by the bridge (1.9.0 on); null for other clients and older plugins
  pluginVersion: text("plugin_version"),
  // 1.6.0: the agent's check interval when this session said hello; its Listening status and "checks every N
  // min" use it. Null for sessions from before 1.6.0: they use the agent's current setting.
  listenEvery: integer("listen_every"),
  // 1.21.1 (SPEC §6.2 hello parent_session): the open session of the same agent that started this one as a subagent;
  // the Agents page and the chat's To picker list it under that session
  parentSessionId: uuid("parent_session_id").references((): AnyPgColumn => agentSessions.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("agent_sessions_mcp_key").on(t.agentId, t.mcpSessionId), index("agent_sessions_ws_idx").on(t.workspaceId, t.lastSeenAt), index("agent_sessions_parent_idx").on(t.parentSessionId).where(sql`${t.parentSessionId} is not null`)]);

// v1.3.0: a card belongs to the session that set_working on it. One holder per card (the key), several cards per
// session. Another live or idle session's set_working is refused; an ended holder's card crosses only through a person
// (hand-off) or a new session of the same agent on the same board and repository resuming it.
export const sessionCards = pgTable("session_cards", {
  cardId: uuid("card_id").primaryKey().references(() => cards.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => agentSessions.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  note: text("note"),
  since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
  // 1.24.0: the session's last set_working on it (since stays when it says the same card again): usage reports count
  // for the card it named last
  setAt: timestamp("set_at", { withTimezone: true }),
}, (t) => [index("session_cards_session_idx").on(t.sessionId), index("session_cards_ws_idx").on(t.workspaceId)]);

// 1.24.0 (SPEC §6.2g): agent usage, hosted Pro only. One row per model per usage report, holding the change since the
// conversation's last report (clients send running totals per conversation, `run`, kept per agent so a conversation
// that moves to a new session isn't counted again; "session:<id>" when the client names none): summing never counts twice. The
// card and board are the ones the session was working on (set_working) when the report came. cost_usd is an estimate
// (tokens x list price, src/server/usage-prices.ts); null for a model without a list price.
export const agentUsage = pgTable("agent_usage", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "set null" }),
  run: text("run").notNull(),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "set null" }),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "set null" }),
  model: text("model").notNull(),
  effort: text("effort"),
  inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
  outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
  cacheWriteTokens: bigint("cache_write_tokens", { mode: "number" }).notNull().default(0),
  cacheWrite1hTokens: bigint("cache_write_1h_tokens", { mode: "number" }).notNull().default(0),
  cacheReadTokens: bigint("cache_read_tokens", { mode: "number" }).notNull().default(0),
  toolCalls: integer("tool_calls").notNull().default(0),
  subagents: integer("subagents").notNull().default(0),
  costUsd: doublePrecision("cost_usd"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("agent_usage_run_idx").on(t.agentId, t.run, t.model), index("agent_usage_ws_idx").on(t.workspaceId, t.createdAt), index("agent_usage_card_idx").on(t.cardId), index("agent_usage_agent_idx").on(t.agentId, t.createdAt)]);

// Shared agent memory (v1.3.0; SPEC §6.2d): what every agent here is told when it starts (hello). Workspace or
// board scope only; the agent level stays its owner's instructions. Written only by people (editMemory, §3.1) or by a
// person approving an agent's proposal (proposal_id); never filled from card, comment or chat text. Every change is
// one audit_log row (memory.created|edited|turned_on|turned_off|deleted).
export const memories = pgTable("memories", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  scope: text("scope").$type<MemoryScope>().notNull(),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  type: text("type").$type<MemoryType>().notNull(),
  why: text("why").notNull().default(""),
  on: boolean("on").notNull().default(true),
  authorType: actorEnum("author_type").notNull(), // 'agent' when it came from an approved proposal
  authorId: uuid("author_id"),
  addedById: uuid("added_by_id").references(() => users.id, { onDelete: "set null" }), // the person who added or approved it
  proposalId: uuid("proposal_id"),
  updatedById: uuid("updated_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("memories_ws_scope_idx").on(t.workspaceId, t.scope, t.boardId),
  check("memories_scope_check", sql`(${t.scope} = 'workspace' and ${t.boardId} is null) or (${t.scope} = 'board' and ${t.boardId} is not null)`),
  check("memories_type_check", sql`${t.type} in ('rule', 'convention', 'fact', 'preference', 'feedback', 'lesson')`)]);

// Idempotency-Key on agent writes: the first response is replayed for 24 h
export const idempotencyKeys = pgTable("idempotency_keys", {
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(), // method, path and body hash: the same key for another request is refused
  status: integer("status").notNull(),
  response: jsonb("response").$type<unknown>().notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.agentId, t.key] }), index("idempotency_created_idx").on(t.createdAt)]);

// Milestone 5 (decisions, SPEC §5). A decision belongs to a board and to a card only when it was asked on one. origin is
// the agent session that asked; handled_by is the session acting on it now (any session of the same agent may take over).
export interface SessionRef { session_id: string; repo: string | null; branch: string | null; at?: string }
export interface AgentLink { title: string; url: string }
export interface DecisionOption { key: string; label: string; values?: Record<string, string>; recommended?: boolean }
// a board proposal: what the agent proposed, and once created, the board and whether it was edited.
// limit: the owner pressed Create while the Free plan had no board left (the card shows the note until it is created).
export interface BoardProposal { name: string; prefix: string; lists: string[]; repo: string | null; reason: string | null; boardId?: string | null; edited?: boolean; limit?: boolean; visibility?: "workspace" | "private" }
// a memory proposal (v1.3.0): the entry an agent proposes; once added, the entry's id and whether it was edited.
// The scope board lives here, never in decisions.board_id (that would put it in Decisions views, counts and exports).
// feedback and lesson: 1.3.2; a lesson's why holds what happened and what to do instead. Order: as the SPEC lists them
export { MEMORY_TYPES };
export type { MemoryType };
export type MemoryScope = "workspace" | "board";
export interface MemoryProposal { title: string; type: MemoryType; why: string; scope: MemoryScope; boardId: string | null; memoryId?: string | null; edited?: boolean }
export type Proposal = BoardProposal | MemoryProposal;
export const isMemoryProposal = (p: Proposal | null | undefined): p is MemoryProposal => !!p && "scope" in p;
export const asBoardProposal = (p: Proposal | null | undefined): BoardProposal | null => (p && !("scope" in p) ? p : null);
export type DecisionStatus = "open" | "resolved" | "withdrawn" | "expired" | "closed";
// kind 'board' = a board proposal, kind 'memory' = a memory proposal (v1.3.0): no board and no card, always to the agent's
// owner, never in Decisions views or counts;
// status 'expired' (7 days without an answer) and 'closed' (the owner can't create boards any more) are its own
export const decisions = pgTable("decisions", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"card" | "board" | "memory">().notNull().default("card"),
  number: integer("number"), // per workspace, shown as D-12 (1.2.0); null for board proposals, which never show in Decisions
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "cascade" }), // null only for kinds 'board' and 'memory'
  proposal: jsonb("proposal").$type<Proposal | null>(),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  fromType: actorEnum("from_type").notNull(),
  fromId: uuid("from_id"),
  toId: uuid("to_id").references(() => users.id, { onDelete: "set null" }), // always a person
  status: text("status").$type<DecisionStatus>().notNull().default("open"),
  title: text("title").notNull(),
  context: text("context").notNull().default(""),
  blocks: jsonb("blocks").$type<Record<string, unknown>[]>().notNull().default([]),
  columns: jsonb("columns").$type<{ key: string; name: string }[]>().notNull().default([]),
  options: jsonb("options").$type<DecisionOption[]>().notNull().default([]),
  // links the asking agent attached: shown as links, never fetched by the server
  links: jsonb("links").$type<AgentLink[]>().notNull().default([]),
  pr: text("pr"), // 1.3.2: a GitHub pull request URL the decision is about; the header shows its status chip
  answerOption: text("answer_option"), // 'A'…, 'other', or null (answered without options / closed by the agent)
  answerNote: text("answer_note"),
  answeredByType: actorEnum("answered_by_type"),
  answeredById: uuid("answered_by_id"),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
  reopenedAt: timestamp("reopened_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  origin: jsonb("origin").$type<SessionRef | null>(),
  handledBy: jsonb("handled_by").$type<SessionRef | null>(),
  // v1.3.0: the session that owns it (asked it, or was handed it by a person); null = agent-wide (REST agents)
  ownerSessionId: uuid("owner_session_id"),
  // 1.2.0: the first agent read of the answer, the one "nobody picked it up" alert, and hand-offs
  pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
  // read_messages returned it in needs_agent to this session at this time: it isn't returned there again until a person
  // acts on it after that (a cheap no-news check)
  returnedSessionId: uuid("returned_session_id"),
  returnedAt: timestamp("returned_at", { withTimezone: true }),
  unpickedAlertAt: timestamp("unpicked_alert_at", { withTimezone: true }),
  handedFromId: uuid("handed_from_id"), // the agent it was handed (or adopted) from; told once (handed_notice_at)
  handedNoticeAt: timestamp("handed_notice_at", { withTimezone: true }),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("decisions_ws_idx").on(t.workspaceId, t.status), index("decisions_board_idx").on(t.boardId), index("decisions_card_idx").on(t.cardId), index("decisions_to_idx").on(t.toId), index("decisions_from_idx").on(t.fromId), index("decisions_owner_session_idx").on(t.ownerSessionId),
  // one pending board proposal per agent
  uniqueIndex("decisions_one_pending_proposal").on(t.fromId).where(sql`${t.kind} = 'board' and ${t.status} = 'open'`),
  uniqueIndex("decisions_ws_number_key").on(t.workspaceId, t.number).where(sql`${t.number} is not null`)]);
// the discussion thread; kind 'system' lines are written by Kumiban (e.g. a session picking the decision up)
export const decisionMessages = pgTable("decision_messages", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  authorType: actorEnum("author_type").notNull(),
  authorId: uuid("author_id"),
  kind: text("kind").$type<"comment" | "system">().notNull().default("comment"),
  body: text("body").notNull(),
  createdAt: created(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [index("decision_messages_dec_idx").on(t.decisionId, t.createdAt), index("decision_messages_ws_idx").on(t.workspaceId)]);
export const decisionReads = pgTable("decision_reads", {
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.decisionId, t.userId] }), index("decision_reads_user_idx").on(t.userId, t.workspaceId)]);
// custom views on the Decisions page, per person per workspace; no rows = the defaults
export const decisionViews = pgTable("decision_views", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  status: text("status").$type<"open" | "resolved" | "any" | "archived">().notNull().default("open"),
  waitingOn: text("waiting_on").notNull().default("any"), // 'me' | 'any' | a user id
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "set null" }),
  position: text("position").notNull(),
  createdAt: created(),
}, (t) => [index("decision_views_user_idx").on(t.workspaceId, t.userId)]);
// in-app notifications: the five types of SPEC §5.2, plus "import" (an import from Trello finished or stopped)
export type NotificationType = "ask" | "answer" | "mention" | "reply" | "assign" | "import" | "comment" | "unpicked" | "decision_on_card" | "card_moved" | "due" | "limit" | "billing"; // 1.19.0 billing: bell only (payment failed, asked to upgrade)
export const notifications = pgTable("notifications", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").$type<NotificationType>().notNull(), // decision_on_card: bell only; 1.12.0: card_moved, due, limit (text column, no migration)
  actorType: actorEnum("actor_type").notNull(),
  actorId: uuid("actor_id"),
  decisionId: uuid("decision_id").references(() => decisions.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  excerpt: text("excerpt"), // the comment or message quoted in an email or Slack DM (mention, reply)
  commentId: uuid("comment_id"), // a card comment (groups comment emails)
  readAt: timestamp("read_at", { withTimezone: true }),
  // email and Slack delivery: null = still to decide; set when sent or skipped (settings, not connected, already read)
  emailAt: timestamp("email_at", { withTimezone: true }),
  slackAt: timestamp("slack_at", { withTimezone: true }),
  pushAt: timestamp("push_at", { withTimezone: true }), // 1.25.0: browser push, the same meaning as slack_at
  createdAt: created(),
}, (t) => [index("notifications_user_idx").on(t.userId, t.workspaceId, t.createdAt), index("notifications_out_idx").on(t.createdAt).where(sql`${t.emailAt} is null or ${t.slackAt} is null or ${t.pushAt} is null`)]);

// Email and Slack (SPEC §6.4, "Emails", "Slack"). One row per person; no row = the defaults (src/server/notify/prefs.ts).
// events: per type, which of email and Slack are on. Active hours: hours 0-23 in the person's zone (users.time_zone);
// from == to means all day.
// 1.25.0: push (browser push). Rows saved before 1.25.0 have no push value; prefsOf fills it from the defaults.
export type NotifyChannel = "email" | "slack" | "push";
// 1.12.0: assign (cards made yours), moved (cards you are on change list), due (due tomorrow or overdue), limit
// (your agent hit its spending limit)
export type NotifyEvent = "ask" | "answer" | "mention" | "reminder" | "comment" | "chat" | "assign" | "moved" | "due" | "limit";
export type NotifyMatrix = Record<NotifyEvent, { email: boolean; slack: boolean; push?: boolean }>;
export const userNotificationPrefs = pgTable("user_notification_prefs", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  events: jsonb("events").$type<NotifyMatrix>().notNull(),
  activeFrom: integer("active_from").notNull().default(9),
  activeTo: integer("active_to").notNull().default(18),
  weekdaysOnly: boolean("weekdays_only").notNull().default(false),
  // the last batched sends, for "within 2 minutes" (Slack questions) and "within 5 minutes" (mention emails); the two
  // reminder columns are no longer read (1.16.0: decision_reminders holds each decision's steps)
  slackAskAt: timestamp("slack_ask_at", { withTimezone: true }),
  emailMentionAt: timestamp("email_mention_at", { withTimezone: true }),
  emailReminderAt: timestamp("email_reminder_at", { withTimezone: true }),
  slackReminderAt: timestamp("slack_reminder_at", { withTimezone: true }),
  updatedAt: updated(),
});
// the Kumiban Slack app installed in a Slack workspace (team); the bot token is sealed with ENCRYPTION_KEY's Slack key ("v2."), or SLACK_TOKEN_KEY before 1.17.0 ("v1.")
export const slackInstallations = pgTable("slack_installations", {
  id: id(),
  teamId: text("team_id").notNull(),
  teamName: text("team_name").notNull(),
  botUserId: text("bot_user_id"),
  botTokenEnc: text("bot_token_enc").notNull(),
  installedBy: uuid("installed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("slack_installations_team_key").on(t.teamId)]);
// a person's own Slack account, linked through "Connect Slack": DMs go here
export const slackLinks = pgTable("slack_links", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  installationId: uuid("installation_id").notNull().references(() => slackInstallations.id, { onDelete: "cascade" }),
  slackUserId: text("slack_user_id").notNull(),
  slackUserName: text("slack_user_name").notNull().default(""),
  // 1.12.0: the workspace this link was made from (Connect Slack in that workspace's settings); what the
  // person asks in the DM is answered from it. Null for older links: their first workspace is used.
  workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [index("slack_links_inst_idx").on(t.installationId)]);
// 1.12.0: the workspace's Slack connection, set up once by an owner or admin: which installation (Slack team) it
// posts with, who connected it and when. One per workspace; disconnecting deletes it (and its channel mappings).
export const slackWorkspaces = pgTable("slack_workspaces", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  installationId: uuid("installation_id").notNull().references(() => slackInstallations.id, { onDelete: "cascade" }),
  connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("slack_workspaces_ws_key").on(t.workspaceId), index("slack_workspaces_inst_idx").on(t.installationId)]);
// a channel the workspace posts to: board_id null = every shared board (workspace-wide). events: the webhook event names
// (SLACK_EVENTS, src/server/slack-channels.ts). broken_at/broken_reason: Slack refused the channel for good (deleted,
// archived, the app not in a private channel, the token revoked); nothing posts there until someone saves it again.
// One board can't map to the same channel twice: two partial unique indexes, because a plain unique index treats every
// null board_id as different (and NULLS NOT DISTINCT needs Postgres 15).
export const slackChannels = pgTable("slack_channels", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "cascade" }),
  channelId: text("channel_id").notNull(),
  channelName: text("channel_name").notNull(),
  events: text("events").array().$type<SlackEvent[]>().notNull(),
  brokenAt: timestamp("broken_at", { withTimezone: true }),
  brokenReason: text("broken_reason"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index("slack_channels_ws_idx").on(t.workspaceId),
  uniqueIndex("slack_channels_board_key").on(t.boardId, t.channelId).where(sql`${t.boardId} is not null`),
  uniqueIndex("slack_channels_ws_key").on(t.workspaceId, t.channelId).where(sql`${t.boardId} is null`),
]);
// one post per event per channel, the payload fixed when the event happened (like webhook_deliveries). status: pending
// (waiting or retrying), ok, failed (gave up, or the channel broke). next_at moves forward as a lease and with each retry.
export const slackPosts = pgTable("slack_posts", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  channelMapId: uuid("channel_map_id").notNull().references(() => slackChannels.id, { onDelete: "cascade" }),
  event: text("event").$type<SlackEvent>().notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"pending" | "ok" | "failed">().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  error: text("error"),
  createdAt: created(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (t) => [index("slack_posts_map_idx").on(t.channelMapId, t.createdAt), index("slack_posts_due_idx").on(t.nextAt).where(sql`${t.status} = 'pending'`)]);
// 1.12.0: DMs people send the Kumiban app (Slack's message.im events), queued for the slack-inbound job.
// event_id dedupes Slack's retries; the text is cleared once replied to, and rows go after a day (the job prunes).
export const slackInbound = pgTable("slack_inbound", {
  eventId: text("event_id").primaryKey(),
  teamId: text("team_id").notNull(),
  slackUserId: text("slack_user_id").notNull(),
  text: text("text").notNull(),
  doneAt: timestamp("done_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [index("slack_inbound_pending_idx").on(t.createdAt).where(sql`${t.doneAt} is null`)]);
// one-click unsubscribe links in notification emails: one token per email, stored hashed, turns one type's email off
export const unsubscribeTokens = pgTable("unsubscribe_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  event: text("event").$type<NotifyEvent>().notNull(),
  tokenHash: text("token_hash").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: created(),
}, (t) => [uniqueIndex("unsubscribe_tokens_hash_key").on(t.tokenHash), index("unsubscribe_tokens_created_idx").on(t.createdAt)]);
// 1.12.0: due-date notices already sent (src/server/due-dates.ts): one per card, person, kind and due date, so each
// fires once; a new due date is a new key, and the job drops rows for a date the card no longer has
export const dueNotices = pgTable("due_notices", {
  cardId: uuid("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"soon" | "overdue">().notNull(),
  dueDate: date("due_date").notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.cardId, t.userId, t.kind, t.dueDate] }), index("due_notices_ws_idx").on(t.workspaceId), check("due_notices_kind_check", sql`${t.kind} in ('soon', 'overdue')`)]);

// Decision reminders (SPEC "Notifications (per person)"): one row per open decision and the person it waits on, the
// reminders sent and when the last went out. The next is due 1 h after wait_from, 3 h after the first, then a day after
// the last (src/server/notify/deliver.ts). A wait_from that no longer matches the decision (reopened) starts again.
export const decisionReminders = pgTable("decision_reminders", {
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  waitFrom: timestamp("wait_from", { withTimezone: true }).notNull(),
  sent: integer("sent").notNull().default(0),
  lastAt: timestamp("last_at", { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.decisionId, t.userId] }), index("decision_reminders_ws_idx").on(t.workspaceId)]);

// Milestone 6 (chat with agents, SPEC §6.3a, "Chat panel"). One conversation per agent and person. A person's message
// carries the board it is about and, when sent "To" one session, that session; claimed_session_id records the one
// session that took it (others skip it while that session is live). fetched_at: the agent read it ("Read");
// seen_at: the person saw the agent's message (unread counts). sender 'system' = lines Kumiban writes.
export interface ChatRef { type: "card" | "board" | "decision"; id: string }
export const dmMessages = pgTable("dm_messages", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sender: actorEnum("sender").notNull(),
  body: text("body").notNull(),
  refs: jsonb("refs").$type<ChatRef[]>().notNull().default([]),
  context: jsonb("context").$type<ChatRef | null>(),
  // links an agent sent: shown as links, never fetched by the server
  links: jsonb("links").$type<AgentLink[]>().notNull().default([]),
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "set null" }),
  targetSessionId: uuid("target_session_id"),
  fromSessionId: uuid("from_session_id"),
  replyToId: uuid("reply_to_id"),
  claimedSessionId: uuid("claimed_session_id"),
  // v1.3.0: sent in that session's own chat; only that session reads it (never re-offered). null = the main chat
  threadSessionId: uuid("thread_session_id"),
  // a board proposal shown as a card in this chat
  decisionId: uuid("decision_id").references(() => decisions.id, { onDelete: "cascade" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
  // 1.2.0: the one unpicked alert and a hand-off to another agent. 1.6.3: the receipt is fetched_at
  // alone; "Picked up by <session>" is fetched_at plus claimed_session_id (picked_up_at dropped)
  unpickedAlertAt: timestamp("unpicked_alert_at", { withTimezone: true }),
  handedToId: uuid("handed_to_id"),
  seenAt: timestamp("seen_at", { withTimezone: true }),
  // 1.23.1 (SPEC §6.3a "To: all sessions on a board"): sent to every open session on its board; who got it and who
  // picked it up are its dm_recipients rows (claimed_session_id stays empty)
  broadcast: boolean("broadcast").notNull().default(false),
  // 1.10.1: the stored order. Lists order by (created_at, seq) and older pages page by that pair, so messages
  // written in the same millisecond keep the order they were written in (ids are random)
  seq: bigserial("seq", { mode: "number" }).notNull(),
  createdAt: created(),
}, (t) => [index("dm_messages_ws_idx").on(t.workspaceId), index("dm_messages_agent_idx").on(t.agentId, t.createdAt), index("dm_messages_thread_idx").on(t.agentId, t.userId, t.threadSessionId, t.createdAt), index("dm_messages_order_idx").on(t.agentId, t.userId, t.createdAt, t.seq)]);
// 1.23.1: a broadcast message's recipients, fixed when it was sent (a session that opens later isn't one), each with
// its own receipt ("Picked up by n of N")
export const dmRecipients = pgTable("dm_recipients", {
  messageId: uuid("message_id").notNull().references(() => dmMessages.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => agentSessions.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.messageId, t.sessionId] }), index("dm_recipients_session_idx").on(t.sessionId), index("dm_recipients_ws_idx").on(t.workspaceId)]);
export type Role = (typeof roleEnum.enumValues)[number];

// Import from Trello (SPEC "Import from Trello"). A draft holds the parsed boards (payload) while the person picks boards
// and people; start queues it; the in-process runner (src/server/imports/runner.ts) claims it with FOR UPDATE SKIP LOCKED
// and imports each board in one transaction (fully or not at all). payload is dropped when the import is done.
export type ImportStatus = "draft" | "queued" | "running" | "done" | "failed";
export interface ImportBoardRow { trelloId: string; name: string; color: string; status: "waiting" | "working" | "done" | "failed"; boardId: string | null; counts: Record<string, number> | null }
export const imports = pgTable("imports", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  source: text("source").$type<"json" | "trello">().notNull(),
  byUser: uuid("by_user").references(() => users.id, { onDelete: "set null" }),
  status: text("status").$type<ImportStatus>().notNull().default("draft"),
  boards: jsonb("boards").$type<ImportBoardRow[]>().notNull().default([]),
  counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
  skipped: jsonb("skipped").$type<string[]>().notNull().default([]),
  options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
  payload: jsonb("payload").$type<unknown[] | null>(),
  error: text("error"),
  createdAt: created(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  // the import dialog polls while open; an import finishing with nobody watching sends import-finished
  watchedAt: timestamp("watched_at", { withTimezone: true }),
}, (t) => [index("imports_ws_idx").on(t.workspaceId, t.createdAt), index("imports_queued_idx").on(t.createdAt).where(sql`${t.status} in ('queued', 'running')`)]);

// Hardening. Rate-limit windows shared by every server process: one row per key, a fixed window.
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  hits: integer("hits").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
}, (t) => [index("rate_limits_reset_idx").on(t.resetAt)]);

// per-agent request metrics: one row per agent per UTC day (requests, errors, total time)
export const agentRequestStats = pgTable("agent_request_stats", {
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  requests: integer("requests").notNull().default(0),
  errors: integer("errors").notNull().default(0),
  rateLimited: integer("rate_limited").notNull().default(0),
  totalMs: bigint("total_ms", { mode: "number" }).notNull().default(0),
}, (t) => [primaryKey({ columns: [t.agentId, t.day] }), index("agent_stats_ws_idx").on(t.workspaceId, t.day)]);

// scheduled jobs (src/server/jobs.ts): a process claims a due job by moving last_run_at, so only one process runs it
export const jobRuns = pgTable("job_runs", {
  name: text("name").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
});

// Outgoing webhooks (SPEC 6.3), one set per workspace, managed by the owner and admins. The signing secret is kept as
// written because every delivery is signed with it (HMAC needs the secret itself); it is only shown on create and rotate.
// failures counts failed attempts in a row; failing_since is when the current failing streak began (null after a
// success). After 3 days of failed deliveries the endpoint is switched off (disabled_at, src/server/webhooks.ts).
// card.updated is kept for endpoints that already have it; new endpoints are offered SPEC's list (1.4.0). 1.10.1:
// decision.reassigned, .withdrawn, .handed and card.assigned, opt-in (an endpoint gets only the events it lists).
export type WebhookEvent = "card.created" | "card.updated" | "card.moved" | "card.assigned" | "comment.created" | "decision.created" | "decision.answered"
  | "decision.reassigned" | "decision.withdrawn" | "decision.handed" | "message.created";
// 1.14.0: what a workspace Slack channel can take: the webhook events plus decision.commented, which is
// channel-only (webhook endpoints can't list it until SPEC §6.3 says so; DECISIONS.md)
export type SlackEvent = WebhookEvent | "decision.commented";
// a delivery's event: a real one, or "webhook.test" (Settings › Webhooks › Send a test event)
export type DeliveryEvent = WebhookEvent | AgentEventType | "webhook.test";
// v1.3.0: agent_id set = one agent's own callback (Manage agent), not a workspace endpoint: it gets only the
// events addressed to that agent (AgentEventType), never shows in Settings › Webhooks, and goes with the agent
export const webhooks = pgTable("webhooks", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  events: text("events").array().$type<(WebhookEvent | AgentEventType)[]>().notNull(),
  secret: text("secret").notNull(),
  // after Roll secret the old one still signs for 24 h (a second v1= in the signature header), sealed the same way
  prevSecret: text("prev_secret"),
  prevSecretUntil: timestamp("prev_secret_until", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
  failures: integer("failures").notNull().default(0),
  failingSince: timestamp("failing_since", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  disabledReason: text("disabled_reason"),
  // 1.5.0 (SPEC §6.3 Callback URL): an agent's callback gets one POST per 30 s window; batch_at is when the last was queued
  batchAt: timestamp("batch_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index("webhooks_ws_idx").on(t.workspaceId), uniqueIndex("webhooks_agent_key").on(t.agentId)]);

// one row per event per endpoint; the payload is fixed when the event happens. status: pending (waiting or retrying),
// ok, failed (gave up). next_at: when the sweep may try it; a claimed row's next_at moves forward as a lease.
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: id(),
  webhookId: uuid("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  event: text("event").$type<DeliveryEvent>().notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"pending" | "ok" | "failed">().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  responseStatus: integer("response_status"),
  error: text("error"),
  createdAt: created(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
}, (t) => [index("webhook_deliveries_hook_idx").on(t.webhookId, t.createdAt), index("webhook_deliveries_due_idx").on(t.nextAt).where(sql`${t.status} = 'pending'`)]);

// v1.3.0 (SPEC §6.3 "Real-time delivery"): one row per event addressed to an agent, for the session that owns
// it (null: any of its sessions). Ids only, never content: read_messages reads the content with the agent's own access.
// seq numbers the events for the MCP stream's id: and Last-Event-ID, on every replica. Kept 30 days (retention job).
// memory_updated (1.3.2): a memory entry the agent is told about was added, edited, turned on or off, or deleted
// 1.10.0: decision.reassigned, decision.withdrawn, decision.handed and proposal.resolved (the type is text: no migration)
export type AgentEventType = "decision.answered" | "decision.commented" | "decision.reopened" | "mention" | "chat" | "card.changed" | "memory_updated"
  | "decision.reassigned" | "decision.withdrawn" | "decision.handed" | "proposal.resolved";
export const agentEvents = pgTable("agent_events", {
  id: id(),
  seq: bigserial("seq", { mode: "number" }).notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "set null" }),
  type: text("type").$type<AgentEventType>().notNull(),
  decisionId: uuid("decision_id").references(() => decisions.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  commentId: uuid("comment_id"),
  messageId: uuid("message_id"),
  memoryId: uuid("memory_id"), // no foreign key: a deleted entry is news too
  actorType: actorEnum("actor_type").notNull(),
  actorId: uuid("actor_id"),
  createdAt: created(),
  // 1.5.0: when a POST to the agent's callback URL took this event (claimed per row, so none is sent twice or skipped)
  postedAt: timestamp("posted_at", { withTimezone: true }),
}, (t) => [index("agent_events_agent_seq_idx").on(t.agentId, t.seq), index("agent_events_created_idx").on(t.createdAt)]);

// the notification engine's outbox (1.9.0; src/server/events.ts): one row per thing that happened that someone
// may hear about, written by publish() in the change's own transaction. The router reads it and writes the existing
// stores (notifications, agent_events, webhook_deliveries, live events). Subjects are ids without foreign keys: an event
// outlives what it was about. routed_at: when the router delivered it (phase 1 routes inline, so it is set at once).
export const events = pgTable("events", {
  id: id(),
  seq: bigserial("seq", { mode: "number" }).notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  actorType: actorEnum("actor_type").notNull(),
  actorId: uuid("actor_id"),
  boardId: uuid("board_id"),
  cardId: uuid("card_id"),
  decisionId: uuid("decision_id"),
  commentId: uuid("comment_id"),
  messageId: uuid("message_id"),
  memoryId: uuid("memory_id"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
  routedAt: timestamp("routed_at", { withTimezone: true }),
}, (t) => [index("events_seq_idx").on(t.seq), index("events_created_idx").on(t.createdAt)]);

// Settings › Workspace › Export (SPEC §7 Settings modal): prepared in the background, stored as a file and emailed as a
// link only the person who asked can open, for 7 days
export type ExportStatus = "queued" | "running" | "done" | "failed";
export const workspaceExports = pgTable("workspace_exports", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").$type<ExportStatus>().notNull().default("queued"),
  fileKey: text("file_key"),
  size: integer("size"),
  error: text("error"),
  createdAt: created(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
}, (t) => [index("workspace_exports_ws_idx").on(t.workspaceId, t.createdAt), index("workspace_exports_due_idx").on(t.createdAt).where(sql`${t.status} in ('queued', 'running')`)]);

// Files waiting to leave storage (src/server/storage-deletions.ts). A row is written in the same transaction that deletes
// the rows pointing at the file, so a crash in between never leaves the file behind; the job runner removes it and
// retries with backoff until the store says it is gone. prefix: every file under key (a deleted workspace's folders).
export const storageDeletions = pgTable("storage_deletions", {
  id: id(),
  key: text("key").notNull(),
  prefix: boolean("prefix").notNull().default(false),
  attempts: integer("attempts").notNull().default(0),
  nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  lastError: text("last_error"),
  createdAt: created(),
}, (t) => [index("storage_deletions_due_idx").on(t.nextAt)]);

// Undo for removing a person, an agent or a board label, taking someone off a board, revoking an invite, withdrawing a
// decision, removing an agent's picture or deleting a webhook (src/server/removals.ts; labels: POST /labels/:id/restore):
// what undo needs to put things back, kept for a short window; the job runner finishes the removal (agents deleted for
// good, emails sent) once the window has passed. A label is deleted at once; its row and the cards it was on wait here.
export type RemovalData =
  | { kind: "member"; role: Role; title: string | null; joinedAt: string; boards: string[]; cards: string[]; decisions: string[]; heir: string | null; decisionHeir?: string | null; agents: string[] }
  | { kind: "agent"; agents: string[] }
  | { kind: "label"; label: { boardId: string; name: string; color: string; position: string; createdAt: string }; cards: string[] }
  // the rest have no agents and send no emails; subject_id is the board member, invitation, decision, agent or webhook
  | { kind: "board_member"; boardId: string }
  | { kind: "invite" }
  | { kind: "decision_withdrawn"; items: string[]; notifications: string[] }
  | { kind: "agent_picture"; key: string }
  | { kind: "webhook"; active: boolean }
  // 1.23.0 (SPEC §11n item 8): a person released a card from the session holding it; subject_id is the card
  | { kind: "card_hold"; sessionId: string; agentId: string; note: string | null; since: string }
  // a board moved to another workspace; subject_id is the board, workspace_id the one it went to.
  // Undo moves it back and puts back what the move changed, where nothing changed since.
  | { kind: "board_move"; from: string; prefix: string; position: string; repo: string | null; members: string[]; owners: [string, string][]; deciders: [string, string][]; cardAgents: [string, string][]; withdrawn: string[]; invites: string[] };
export const removals = pgTable("removals", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  subjectId: uuid("subject_id").notNull(), // the person (member), the agent or the label removed
  removedBy: uuid("removed_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  byName: text("by_name").notNull(),
  data: jsonb("data").$type<RemovalData>().notNull(),
  undoUntil: timestamp("undo_until", { withTimezone: true }).notNull(),
  createdAt: created(),
}, (t) => [index("removals_due_idx").on(t.undoUntil)]);

// v1.3.0: the Kumiban GitHub App installed on an organisation or account, one per workspace; used only to list
// its repositories for the Linked repository picker. The installation id is sealed (AES-256-GCM) with ENCRYPTION_KEY's GitHub key, or GITHUB_TOKEN_KEY before 1.17.0;
// installation access tokens are minted per request (they last an hour) and never stored.
export const githubInstallations = pgTable("github_installations", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  installationIdEnc: text("installation_id_enc").notNull(),
  accountLogin: text("account_login").notNull(),
  accountType: text("account_type").$type<"Organization" | "User">().notNull(),
  connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex("github_installations_workspace_key").on(t.workspaceId)]);

// v1.3.0: GitHub webhook deliveries already handled (X-GitHub-Delivery), so a redelivery does nothing twice;
// swept after 30 days by the retention job
export const githubDeliveries = pgTable("github_deliveries", {
  deliveryId: text("delivery_id").primaryKey(),
  event: text("event").notNull(),
  createdAt: created(),
}, (t) => [index("github_deliveries_created_idx").on(t.createdAt)]);

// 1.3.2 (SPEC "GitHub — A8"): the last known status of a GitHub pull request linked on a card or a decision, per
// workspace, read through the workspace's GitHub App installation. Refreshed on read when older than PR_STATUS_MS
// (src/server/github-pr.ts) and dropped on any pull_request webhook event for it, so the next read fetches it again.
export type PrState = "open" | "draft" | "merged" | "closed";
export type PrChecks = "passing" | "failing" | "pending";
export const githubPrStatus = pgTable("github_pr_status", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  repo: text("repo").notNull(), // owner/name, lower case
  number: integer("number").notNull(),
  state: text("state").$type<PrState>().notNull(),
  checks: text("checks").$type<PrChecks>(),
  title: text("title").notNull().default(""),
  mergedAt: timestamp("merged_at", { withTimezone: true }), // when merged (the card status line's "Merged Dec 3")
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.repo, t.number] }), index("github_pr_status_repo_idx").on(t.repo, t.number)]);

// 1.18.0: "Request an invite" on an invite-only server (src/server/routes/invite-requests.ts). One row per address,
// lower-cased; nothing else is kept (no IP: the per-IP limit lives only in rate_limits while its window is open).
// Deleted after INVITE_REQUEST_KEEP_MS by the retention job.
export const inviteRequests = pgTable("invite_requests", {
  id: id(),
  email: text("email").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("invite_requests_email_idx").on(t.email), index("invite_requests_created_idx").on(t.createdAt)]);

// 1.19.0: Stripe webhook events already handled, so a redelivered event changes nothing (SPEC §6b, webhooks are idempotent)
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(), // Stripe's event id (evt_…)
  type: text("type").notNull(),
  createdAt: created(),
});
