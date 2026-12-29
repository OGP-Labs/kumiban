// SPDX-License-Identifier: FSL-1.1-MIT
// The shapes the API returns (src/server routes), shared by integration/ and ui/.
import type { Workflow } from "../../shared/workflow.ts";

export type Theme = "system" | "light" | "dark" | "crisp" | "warm";
export type Role = "owner" | "admin" | "member" | "guest";
export interface User { id: string; email: string; name: string; initials: string; avatarColor: string; theme: Theme; timeZone?: string | null; tipsDismissed: string[]; verified: boolean; hasPassword: boolean; hasGoogle?: boolean }
export interface WorkspaceRef { id: string; name: string; slug: string; color: string; role: Role; title: string | null; decisionsOnly: boolean; startPage?: "home" | "decisions"; minimalEmail?: boolean; minimalMe?: boolean; plan?: "free" | "pro" | "exempt"; planBoards?: number } // plan, planBoards: billing on only (1.20.2)
export interface Me { user: User; tipsUsed: string[]; workspaces: WorkspaceRef[]; config: { billing: boolean; sourceUrl: string } }
export interface Config { setupNeeded: boolean; allowSignup: boolean; google: boolean; billing: boolean; sourceUrl: string; chatKeepDays: number; activityKeepDays: number; contactEmail: string; inviteRequests?: boolean; push?: boolean } // push (1.25.0): browser push is set up on this server
export interface Member { id: string; name: string; email?: string; initials: string; avatarColor: string; role: Role; title: string | null }
export interface Invitation { id: string; email: string; role: Role; expiresAt: string }
// The boot block the server puts in the app's page (src/server/web.ts): what GET /config and GET /me answered for this
// session (me null = signed out), so the first paint needs no round trip for either. Read once; later calls get null,
// so every later refresh of me (sign-in, role change, settings) fetches. Missing or malformed: null, and the app fetches.
export interface Boot { config: Config; me: Me | null }
// boards (SPEC §4, §7 Board)
export type Priority = "none" | "low" | "high" | "urgent";
export interface Background { kind: "preset" | "image"; value: string }
export interface BoardRef { readOnly?: boolean; id: string; name: string; prefix: string; color: string; background: Background | null; visibility: "workspace" | "private"; createdBy: string; archivedAt: string | null; position: string; starred: boolean; muted?: boolean; repo?: string | null; description?: string; workflow?: Workflow | null; adoptSameOwner?: boolean; adoptOthers?: boolean; can?: { edit: boolean; delete: boolean } } // can: board lists only (sidebar and Home tile menus)
export interface List { id: string; name: string; position: string; wipLimit: number | null; archivedAt: string | null }
export interface Label { id: string; name: string; color: string; position: string }
export interface Card { id: string; ref: string; number: number; boardId: string; listId: string; title: string; description: string; ownerId: string | null; dueDate: string | null; priority: Priority; done: boolean; position: string; archivedAt: string | null; labelIds: string[]; agentIds?: string[]; peopleIds?: string[]; counts?: CardCounts; linkUrls?: string[]; prMergedAt?: string | null }
export interface CardCounts { comments: number; files: number; items: number; done: number; links?: number }
// an external link on a card (SPEC §5.6, 1.3.0): title and kind come from the URL, never fetched
export interface CardLink { id: string; url: string; title: string; kind: string; addedByType: Actor; addedById: string | null; createdAt: string }
export interface Person { id: string; name: string; initials: string; avatarColor: string; guest?: boolean; role?: Role; title?: string | null } // guest, role, title: card detail only, for people who aren't guests
export interface BoardData { board: BoardRef; can: { edit: boolean; delete: boolean; share: boolean; moveWorkspace?: boolean }; backgroundUrl: string | null; lists: List[]; labels: Label[]; cards: Card[]; people: Person[]; agents?: BoardAgent[]; decisions?: { id: string; number?: number | null; title?: string; cardId: string | null; toId: string | null }[] }
// an agent on the board's cards (card face avatars, board header people)
export interface BoardAgent { id: string; name: string; initials: string; picture: string | null }
// Home, sharing and search (SPEC §7 Home, Share board, "Search palette")
export interface BoardMini { id: string; name: string; prefix: string; color: string; visibility: "workspace" | "private"; starred?: boolean }
export type CardHit = Card & { board: BoardMini };
// Home: needsYou up to 100 rows with their list name, needsYouTotal all of them, hasCards whether any card exists
export interface HomeData { recent: string[]; needsYou: (CardHit & { listName: string })[]; needsYouTotal: number; hasCards: boolean; started: { firstCard: boolean; agent: boolean } }
export interface DecisionHit { id: string; title: string; status: "open" | "resolved" | "withdrawn"; waitingOnMe: boolean; unread: boolean; ref: string; cardId: string | null; createdAt: string; board: BoardMini; line: string }
export interface AgentHit { id: string; name: string; initials: string; picture: string | null; clientLabel: string }
// Search palette › Recent: boards, cards, decisions and chats, newest first, with a type line
export interface RecentHit { kind: "board" | "card" | "decision" | "chat"; id: string; label: string; hint: string; ref?: string; color?: string; boardId?: string; initials?: string; picture?: string | null; status?: string }
// Board menu › Move to another workspace
export interface MoveInfo { board: { id: string; name: string; prefix: string }; workspace: { id: string; name: string }; you: string; counts: { lists: number; cards: number; attachments: number; labels: number; decisions: number }; agents: string[]; sample: number; targets: { id: string; name: string; color: string; prefix: string; prefixChanged: boolean; lostPeople: string[] }[] }
export interface SearchData { q: string; waiting: DecisionHit[]; firstList?: string | null; recent: BoardMini[]; recentItems?: RecentHit[]; cards: CardHit[]; decisions: DecisionHit[]; boards: BoardMini[]; agents: AgentHit[]; people: (Person & { role: Role })[] }
export interface ShareData { visibility: "workspace" | "private"; canShare: boolean; me: string; people: (Person & { role: Role; reason: "member" | "workspace" })[]; candidates: (Person & { role: Role })[]; invitations: { id: string; email: string; role: Role; expiresAt: string; canManage: boolean }[] }
// card detail (SPEC §7 Card detail, §6c attachments, Activity drawer)
export type Actor = "user" | "agent" | "system";
export interface ChecklistItem { id: string; checklistId: string; text: string; done: boolean; position: string; blockedByDecisionId: string | null }
export interface Checklist { id: string; title: string; hideChecked: boolean; position: string; items: ChecklistItem[] }
export interface Attachment { id: string; cardId: string | null; commentId?: string | null; fileName: string; mime: string; size: number; status: "pending" | "ready"; uploaderType: Actor; uploaderId: string | null; createdAt: string; previewUrl: string | null; session?: string | null }
export interface Comment { id: string; authorType: Actor; authorId: string | null; authorName: string | null; source: "trello" | null; body: string; createdAt: string; editedAt: string | null; files?: Attachment[]; session?: string | null }
export interface ActivityEvent { id: string; cardId: string | null; actorType: Actor; actorId: string | null; type: string; payload: Record<string, unknown>; createdAt: string }
export interface CardDetail { card: Card; formerly?: string[]; board: { id: string; name: string; prefix: string }; checklists: Checklist[]; attachments: Attachment[]; links?: CardLink[]; comments: Comment[]; activity: ActivityEvent[]; people: Person[]; agents?: { id: string; name: string; initials: string }[]; me: { id: string; role: Role }; maxUploadMb: number }
export interface BoardActivity { events: ActivityEvent[]; comments: { id: string; cardId: string; actorType: Actor; actorId: string | null; excerpt: string; createdAt: string }[]; cards: { id: string; ref: string; title: string }[] }
export interface Upload { attachment: Attachment; upload: { url: string; method: "PUT"; headers: Record<string, string> } }
// decisions (SPEC §5) and in-app notifications
export interface SessionRef { session_id: string; repo: string | null; branch: string | null; at?: string }
export interface DecOption { key: string; label: string; values?: Record<string, string>; recommended?: boolean }
export interface DecPerson { id: string; name: string; initials: string; avatarColor: string | null; guest?: boolean; title?: string | null } // title: the people who can see the board (Pass to someone else)
export interface DecisionRow {
  id: string; number?: number | null; pickedUpAt?: string | null; unpicked?: boolean; title: string; status: "open" | "resolved" | "withdrawn"; archived: boolean; cardArchived: boolean;
  board: { id: string; name: string; prefix: string; color: string }; card: { id: string; ref: string; title: string } | null;
  from: { type: Actor; id: string | null; name: string; initials: string; avatarColor: string | null; paused: boolean; ownerId: string | null };
  to: DecPerson | null;
  answer: { option: string | null; label: string | null; note: string | null; byType: Actor | null; byId?: string | null; by: string | null; at: string | null } | null;
  origin: SessionRef | null; handledBy: SessionRef | null; project: string | null;
  unread: boolean; createdAt: string; reopenedAt: string | null; lastActivityAt: string;
}
// owner: an agent author's owner ("Claude Code (Ana's)"); files: what a person attached to the comment (1.4.0)
export interface DecMessage { id: string; kind: "comment" | "system"; authorType: Actor; authorId: string | null; name: string; owner?: string | null; initials: string; avatarColor: string | null; body: string; createdAt: string; files?: Attachment[] }
// a link an agent sent: shown as a link, never fetched or previewed by the server
export interface AgentLink { title: string; url: string }
export interface DecisionDetail extends DecisionRow {
  context: string; blocks: Record<string, unknown>[]; columns: { key: string; name: string }[]; options: DecOption[];
  messages: DecMessage[]; attachments: { id: string; fileName: string; mime: string; size: number; url: string }[]; people: DecPerson[];
  links?: AgentLink[];
  pr?: string | null; // 1.3.2: the GitHub pull request the decision is about
  can: { answer: boolean; reassign: boolean; withdraw: boolean; reopen: boolean; archive: boolean };
  // v1.3.0: the session that asked it (null for agent-wide and REST agents)
  ownerSession?: { id: string; status: "listening" | "working" | "idle" | "ended"; canHand: boolean; others?: number } | null;
}
export interface DecView { id: string; name: string; status: "open" | "resolved" | "any" | "archived"; waitingOn: string; agentId: string | null; boardId: string | null }
export interface DecisionsData { decisions: DecisionRow[]; next: string | null; total: number; unread: number; oldestWaiting: string | null; counts?: Record<string, number>; view: string | null; me: string; views: DecView[]; boards: { id: string; name: string; prefix: string; color: string }[]; agents: { id: string; name: string }[] }
export interface Notification { id: string; ids?: string[]; count?: number; type: "ask" | "answer" | "mention" | "reply" | "assign" | "import" | "comment" | "unpicked" | "decision_on_card" | "card_moved" | "due" | "limit" | "billing"; text: string; actor: { type: Actor; name: string; initials: string; avatarColor: string | null }; decisionId: string | null; decisionNum?: number | null; cardId: string | null; cardRef: string | null; boardId: string | null; agentId: string | null; agentSlug?: string | null; proposal?: boolean; read: boolean; createdAt: string }

// Settings › Slack (1.12.0): GET /api/workspaces/:id/slack and the channel picker
export interface SlackMapping { id: string; boardId: string | null; board: string | null; channelId: string; channelName: string; events: string[]; brokenAt: string | null; brokenReason: string | null; createdAt: string }
export interface SlackSettings { configured: boolean; connected: { team: string; by: string | null; at: string } | null; mappings: SlackMapping[]; events: string[]; boards: { id: string; name: string; prefix: string }[] }
export interface SlackChannelPage { channels: { id: string; name: string }[]; next: string }

// Settings › Billing (1.19.0, SPEC §6b): GET /api/workspaces/:id/billing (owner and admins)
export interface Billing {
  plan: "free" | "pro"; exempt: boolean; exemptBy: { owner: string; domain: string } | null; status: "active" | "past_due" | "canceling" | null;
  interval: "month" | "year" | null; pendingInterval: "month" | null; currentPeriodEnd: string | null; graceEnd: string | null;
  seats: number; guests: number; agents: number; prices: { month: number; year: number }; freeBoards: number;
  boards: { id: string; name: string; color: string; readOnly: boolean }[];
  billingEmail: string; card: { brand: string; last4: string } | null; canCancel: boolean; stripeReady: boolean;
  invoices: { id: string; date: string; description: string; amount: number; currency: string; status: "paid" | "failed" | "credit" | "open"; pdf: string | null }[];
}
export interface SwitchPreview { due: number; tax: number; credit: number; yearly: number; renews: string; seats: number; card: { brand: string; last4: string } | null; currency: string; workspace: string }
// Agent usage and estimated cost (1.24.0 API, SPEC §6.2g; screens 1.26.0, §11o item 7). Hosted Pro only: 404 while billing is
// off, 403 not_pro on Free. Members get their own agents only; owners and admins every agent.
export interface UsageSums { input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_read_tokens: number; tool_calls: number; subagents: number; sessions: number; models: string[]; estimated_cost_usd: number | null; cost_complete: boolean }
export interface CardUsageSession extends UsageSums { session: { id: string; repo: string | null; branch: string | null; started_at: string | null } | null; agent: { id: string; name: string }; effort: string | null; first_report_at: string; last_report_at: string }
export interface CardUsage { card: { id: string; ref: string; title: string }; estimate: true; currency: "USD"; sessions: CardUsageSession[]; totals: UsageSums }
export type UsageRow = UsageSums & ({ card: { id: string; ref: string; title: string; boardId: string } } | { board: { id: string; name: string; prefix: string } } | { agent: { id: string; name: string } });
export interface WorkspaceUsage { by: "card" | "board" | "agent"; from: string; to: string; estimate: true; currency: "USD"; rows: UsageRow[] }
