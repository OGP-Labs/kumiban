// SPDX-License-Identifier: FSL-1.1-MIT
// 1.18.0: "Request an invite" on an invite-only server. The landing page's form posts an address with a Cloudflare
// Turnstile token; the token is checked with Cloudflare before anything is written, the address is kept once
// (lower-cased) in invite_requests, where the operator reads it (no email is sent). The reply is the same whether or
// not the address was already there. Off (404) unless inviteRequestsOn.
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Deps } from "../http.ts";
import { body, fail, ip, limit } from "../http.ts";
import { inviteRequestsOn } from "../env.ts";
import { inviteRequests } from "../db/schema.ts";
import { log } from "../observe.ts";

export const TURNSTILE_VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const INVITE_REQUEST_LIMIT = 5; // per IP per hour
const HOUR = 3600e3;

// Cloudflare's answer for this token; a network failure or a non-JSON reply throws
export async function verifyTurnstile(d: Pick<Deps, "env" | "fetchImpl">, token: string, remoteIp: string): Promise<boolean> {
  const form = new URLSearchParams({ secret: d.env.turnstileSecretKey, response: token });
  if (remoteIp && remoteIp !== "local") form.set("remoteip", remoteIp);
  const r = await (d.fetchImpl ?? fetch)(TURNSTILE_VERIFY, { method: "POST", body: form, signal: AbortSignal.timeout(10_000) });
  const j = await r.json() as { success?: unknown };
  return j.success === true;
}

const schema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  turnstileToken: z.string().min(1, "Complete the check.").max(2048),
});

export const inviteRequestRoutes = new Hono<AppEnv>()
  .post("/invite-requests", async (c) => {
    const d = c.get("deps");
    if (!inviteRequestsOn(d.env)) return fail(404, "not_found", "Not found.");
    const from = ip(c);
    await limit(c, `invite-request:${from}`, INVITE_REQUEST_LIMIT, HOUR);
    const v = await body(c, schema);
    let ok: boolean;
    try { ok = await verifyTurnstile(d, v.turnstileToken, from); } catch (e) {
      log("warn", "turnstile check failed to run", { error: e instanceof Error ? e.name : "error" });
      return fail(503, "check_unavailable", "Something went wrong. Try again in a minute.");
    }
    if (!ok) return fail(400, "check_failed", "The check didn’t pass. Try again.");
    await d.db.insert(inviteRequests).values({ email: v.email, createdAt: d.now() }).onConflictDoNothing();
    return c.json({ ok: true });
  });
