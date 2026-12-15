// SPDX-License-Identifier: FSL-1.1-MIT
// Transactional emails: the copy and layout are in design/emails/ (rendered by render.ts); sending is below.
import { article, mail } from "./account.ts";

export interface Email { to: string; subject: string; html: string; text: string; headers?: Record<string, string> }
export interface Mailer { send(m: Email): Promise<void> }

export const verifyEmail = (appUrl: string, to: string, token: string) => mail("verify-email", appUrl, to, { email: to, token });
export const resetEmail = (appUrl: string, to: string, token: string) => mail("reset-password", appUrl, to, { email: to, token });
// "as an admin", "as a member"; the role is one of our own words (Role), never user text
const ROLES = ["admin", "member", "guest"] as const;
export const inviteEmail = (appUrl: string, to: string, token: string, inviter: string, workspace: string, role: string) => {
  const r = ROLES.find((x) => x === role) ?? "member";
  return mail("invite", appUrl, to, { inviter, workspace, initial: ([...workspace.trim()][0] ?? "").toUpperCase(), article: article(r), role: r, token });
};

export class MemoryMailer implements Mailer {
  sent: Email[] = [];
  async send(m: Email) { this.sent.push(m); }
  last(to: string): Email | undefined { return [...this.sent].reverse().find((m) => m.to === to); }
}

// development without SMTP: print the email's links instead of sending
export class ConsoleMailer implements Mailer {
  async send(m: Email) { console.log(`[email] to ${m.to}: ${m.subject}\n${m.text.split("\n").filter((l) => /https?:\/\//.test(l)).join("\n")}`); }
}

// 1.17.0: every email carries Reply-To: CONTACT_EMAIL when the server has one (already checked as an address in env.ts),
// so replies reach a person instead of the no-reply sender; without it, emails go out as before
export function withReplyTo(mailer: Mailer, contactEmail: string): Mailer {
  if (!contactEmail) return mailer;
  return { send: (m) => mailer.send({ ...m, headers: { ...m.headers, "Reply-To": contactEmail } }) };
}

export async function smtpMailer(url: string, from: string): Promise<Mailer> {
  const nodemailer = await import("nodemailer");
  // nodemailer's defaults wait 2 min to connect and 10 min on a silent socket; a stuck SMTP server fails sooner instead
  // (a failed send stays pending and is retried on the next sweep)
  const tx = nodemailer.createTransport({ url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 60_000 });
  return { async send(m) { await tx.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers }); } };
}
