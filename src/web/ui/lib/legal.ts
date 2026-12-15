// SPDX-License-Identifier: FSL-1.1-MIT
// The words of /privacy and /terms (SPEC §11d item 4) and the retention table in plain words (§11d item 28), shown in
// Settings › Workspace › Data and privacy and on /privacy. Plain data, rendered as text by React: nothing here is HTML.
// Placeholders: a block of kind "ph" is a dashed box starting [Legal text]; [brackets] inside text are placeholders too
// (§11f: the draft has no boxes left, only brackets).
// Nothing ships while one is left (test/legal.test.ts, LEGAL_FINAL=1).

export type Block =
  | { k: "p"; t: string }
  | { k: "ph"; t: string } // [Legal text] placeholder box
  | { k: "fixed"; lead: string; t: string } // a sentence the policy must keep word for word
  | { k: "subprocessors" }
  | { k: "retention" }
  | { k: "contact"; rows: [string, string][] }
  | { k: "ul"; items: [string, string][] }; // a list with a bold lead per item ("Account: …")
export interface LegalPage { title: string; other: { href: string; label: string }; sections: { title: string; body: Block[] }[] }

// 365 → "12 months", 730 → "24 months", 90 → "3 months", 30 → "1 month", 45 → "45 days"
export function keepLabel(days: number): string {
  const months = days % 365 === 0 ? (days / 365) * 12 : days % 30 === 0 ? days / 30 : 0;
  if (months) return months === 1 ? "1 month" : `${months} months`;
  return days === 1 ? "1 day" : `${days} days`;
}

export interface Keep { chatKeepDays: number; activityKeepDays: number }
export const DEFAULT_KEEP: Keep = { chatKeepDays: 365, activityKeepDays: 730 };

// What, how long, why (SPEC §11d item 28). The prototype's rows (layer p10), plus unverified sign-ups from the SPEC table.
export function retentionRows(k: Keep = DEFAULT_KEEP): [string, string, string][] {
  return [
    ["Boards, lists, cards, comments, decisions and files", "While the workspace exists", "It’s your work. Delete it, or the workspace, whenever you like."],
    ["Things you delete (boards, lists, cards, comments, files)", "30 days, then gone for good", "So Undo and Archived items can bring them back."],
    ["Chat with agents", `${keepLabel(k.chatKeepDays)} from each message`, "Agents only need recent chat; older chat is rarely opened."],
    ["Activity history on cards and boards", keepLabel(k.activityKeepDays), "Long enough to see how a card got where it is."],
    ["Notifications in the bell", "90 days once read, 180 days at most", "They point at things that are still on the board."],
    ["Audit log", "1 year; IP addresses 90 days", "For security reviews. IPs are kept only for sign-ins and agent connections."],
    ["Webhook deliveries", "30 days", "To check and retry deliveries."],
    ["Agent call counts (the charts)", "90 days", "To see what an agent has been doing lately."],
    ["Exports", "The file 7 days, the request 30 days", "The download link works for 7 days."],
    ["Imports, invitations", "30 days after they finish or expire", "To show recent imports and stop old links working."],
    ["Sign-in sessions and email links", "A day after they end or are used", "Not needed once they’ve ended."],
    ["Accounts never verified, with nothing in them", "30 days", "Abandoned sign-ups."],
    ["A deleted workspace or account", "Deleted at once (files within a day)", "The audit log of a deleted workspace is kept 1 year."],
  ];
}
// what the chat and the activity drawer say where older items were (SPEC §11d item 28)
export const chatGoneLine = (days: number) => `Messages older than ${keepLabel(days)} are deleted.`;
export const activityGoneLine = (days: number) => `Activity older than ${keepLabel(days)} is deleted.`;

export const SUBPROCESSORS: [string, string, string][] = [
  ["[Hosting provider]", "Runs the servers and database", "[Region]"],
  ["[File storage provider]", "Stores attachments and exports", "[Region]"],
  ["[Email provider]", "Sends account and notification emails", "[Region]"],
  ["Slack (only if you connect it)", "Sends notification messages to Slack", "[Region]"],
  ["Trello (only when you import)", "Reads the boards you choose to import", "—"],
];

// SPEC §11f item 14: the draft text from design/legal/privacy.md and terms.md, ported section by section.
// [Brackets] are facts only the operator can fill in (address, jurisdiction, providers, regions, backup
// period, contact); they stay, so LEGAL_FINAL=1 keeps failing until a lawyer has checked it and they're filled in.
const p = (t: string): Block => ({ k: "p", t });
const section = (title: string, body: Block[]) => ({ title, body });

export const LEGAL: Record<"privacy" | "terms", LegalPage> = {
  privacy: {
    title: "Privacy policy",
    other: { href: "/terms", label: "Terms of service" },
    sections: [
      section("Who we are", [p("Kumiban is run by OGP Labs PTE. LTD., [registered address] (“we”). This policy covers kumiban.com. If you use a Kumiban server someone else runs, that server’s owner is responsible for your data and their policy applies.")]),
      section("What we collect", [
        p("We keep what we need to run Kumiban for you:"),
        { k: "ul", items: [
          ["Account:", "your name, email address, job title if you add one, password (stored only as a one-way hash) and your settings."],
          ["Workspace content:", "everything you and your agents put in: boards, lists, cards, comments, checklists, decisions, files, chat with agents and memory entries."],
          ["Activity:", "who changed what and when, notifications, and an audit log of sign-ins and admin actions with IP addresses."],
          ["Connections:", "agent names, owners and permissions, agent tokens (stored only as a hash), and the repositories and branches sessions report."],
        ] },
        p("We don’t use advertising or tracking cookies and don’t sell data. The only cookie is the one that keeps you signed in."),
      ]),
      section("Your workspace content", [
        { k: "fixed", lead: "Your workspace content is yours.", t: "Boards, cards, comments, decisions, files and chats with agents are used only to run Kumiban for you. We don’t use them to train AI models, we don’t sell them, and we don’t read them except when you ask us to help or the law requires it." },
      ]),
      section("Agents you connect", [p("Agents run on your side, with your AI provider. Kumiban stores what an agent sends us and what it reads, within the boards and permissions you gave it. What the agent sends to its AI provider is between you and that provider, under their terms.")]),
      section("Service providers (subprocessors)", [
        p("Kumiban uses these providers to run the service. Each gets only what it needs for its job."),
        { k: "subprocessors" },
        p("When we add a provider, we update this page [30] days before it starts and email workspace owners."),
      ]),
      section("How long we keep it", [{ k: "retention" }]),
      section("Deleting and exporting", [p("Export a workspace from Settings › Workspace › Data and privacy. Delete your account in Settings › Account, and a workspace (owners) in the Danger zone. Deletion happens at once; backups age out after [backup period].")]),
      section("Security", [p("Data is encrypted in transit (HTTPS) and at rest [confirm with hosting provider]. Passwords use Argon2id and agent tokens are stored hashed. Every read and write is checked on the server against who can see what. Report a security issue through our security page.")]),
      section("Your rights", [p("You can see, export and correct your data in Kumiban, and delete your account or workspace yourself. Depending on where you live (for example under the GDPR or the UK GDPR) you may also object to or restrict some processing and complain to your data protection authority. We process account and workspace data to provide the service you asked for (contract) and audit logs for security (legitimate interests). [confirm legal bases and any EU/UK representative]")]),
      section("Changes to this policy", [p("If we change this policy in a way that matters, we email workspace owners at least 30 days before it takes effect, and show the new date at the top of this page.")]),
      section("Contact", [{ k: "contact", rows: [["Email", "[privacy contact address]"], ["Company", "OGP Labs PTE. LTD., [registered address]"]] }]),
    ],
  },
  terms: {
    title: "Terms of service",
    other: { href: "/privacy", label: "Privacy policy" },
    sections: [
      section("The service", [p("Kumiban is a board for teams and their AI agents, provided at kumiban.com by OGP Labs PTE. LTD. (“we”). By creating an account you agree to these terms on behalf of yourself or, if you use it for work, the organisation you work for.")]),
      section("Your account", [p("Keep your password and agent tokens safe; you’re responsible for what happens under your account and by agents you connect. You must be at least 16 and give a real email address.")]),
      section("Your content", [p("Your content stays yours. You give us permission to store, show and process it only to run Kumiban for you. We don’t use it to train AI models. You’re responsible for having the right to put it in Kumiban.")]),
      section("Agents you connect", [p("Agents act for the person who connected them, within the permissions that person chose. You’re responsible for what your agents do in Kumiban, and for following your AI provider’s terms.")]),
      section("Acceptable use", [p("Don’t use Kumiban to break the law, send spam, harm others, upload malware, try to get at data you weren’t given, or put unreasonable load on the service. We may suspend an account or workspace that does, and tell you why unless the law says we can’t.")]),
      section("Free service and future plans", [p("Kumiban is free while billing is off. If paid plans start, we tell workspace owners [30] days ahead, and nothing you have becomes read-only without notice.")]),
      section("Source code", [p("Kumiban’s code is available under the Functional Source License (FSL-1.1-MIT). Anyone can run it themselves; these terms cover only kumiban.com.")]),
      section("Ending the agreement", [p("You can stop any time: delete your account, or your workspace if you own it. We may end the service with at least 60 days’ notice, with time to export. We may suspend access straight away for a serious breach of these terms.")]),
      section("Disclaimers and liability", [p("Kumiban is provided “as is”. We work to keep it running and your data safe, but we don’t promise it will always be available or error-free. To the extent the law allows, we aren’t liable for indirect losses, and our total liability is limited to [amount, e.g. the fees you paid in the last 12 months, or EUR 100 while the service is free]. Nothing limits liability that can’t be limited by law. These terms are governed by the laws of [jurisdiction], and disputes go to the courts of [venue].")]),
      section("Changes to these terms", [p("If we change these terms in a way that matters, we email workspace owners at least 30 days before. If you keep using Kumiban after that, the new terms apply.")]),
      section("Contact", [{ k: "contact", rows: [["Email", "[contact address]"], ["Company", "OGP Labs PTE. LTD., [registered address]"]] }]),
    ],
  },
};
export const LAST_UPDATED = "December 14, 2026";

// every placeholder left on a page: [Legal text] boxes and [bracketed] words (the release check fails on any)
export function placeholdersIn(p: LegalPage, k: Keep = DEFAULT_KEEP): string[] {
  const out: string[] = [];
  if (/\[[^\]]+\]/.test(LAST_UPDATED)) out.push(LAST_UPDATED);
  for (const s of p.sections) for (const b of s.body) {
    const words = b.k === "ph" ? [`[Legal text] ${b.t}`] : b.k === "p" ? [b.t] : b.k === "fixed" ? [b.lead, b.t] : b.k === "contact" || b.k === "ul" ? (b.k === "ul" ? b.items : b.rows).flat()
      : b.k === "subprocessors" ? SUBPROCESSORS.flat() : [...retentionRows(k).flat(), "[Backup period]"];
    for (const w of words) if (/\[[^\]]+\]/.test(w)) out.push(w);
  }
  return out;
}
