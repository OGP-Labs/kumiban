// SPDX-License-Identifier: FSL-1.1-MIT
// The server the end-to-end tests run against (playwright.config.ts webServer): it empties a throwaway database, then
// starts the normal server (src/server/main.ts), which runs the migrations. It reads only E2E_DATABASE_URL, never
// DATABASE_URL, so a developer's own database is never the one emptied.
//
// E2E_DATABASE_URL=memory runs the same server wiring (src/server/start.ts) on an in-memory Postgres (PGlite) instead,
// for local runs without Docker. Without SMTP_URL the emails are kept in memory and served at GET /__e2e/mail?to=…
// (e2e/helpers.ts mail()); that route exists only in this process, never in the app's own routes. docs/testing.md.
import pg from "pg";

const url = process.env.E2E_DATABASE_URL;
if (!url) { console.error("E2E_DATABASE_URL is not set: point it at a throwaway database (it is emptied on every run), or set it to memory"); process.exit(1); }
if (process.env.NODE_ENV === "production") { console.error("refusing to run the e2e server with NODE_ENV=production"); process.exit(1); }

if (url === "memory") {
  const { memory } = await import("../src/server/db/index.ts");
  const { start } = await import("../src/server/start.ts");
  const { MemoryMailer } = await import("../src/server/email/index.ts");
  const mailer = process.env.SMTP_URL ? undefined : new MemoryMailer();
  const wrap = (next: (req: Request) => Response | Promise<Response>) => (req: Request) => {
    const u = new URL(req.url);
    if (!mailer || u.pathname !== "/__e2e/mail") return next(req);
    const to = u.searchParams.get("to") ?? "";
    const messages = mailer.sent.filter((m) => m.to === to).reverse().map((m) => ({ subject: m.subject, text: m.text }));
    return Response.json({ messages });
  };
  await start({ ...(await memory()), ...(mailer ? { mailer } : {}), wrap });
} else {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await c.end();
  process.env.DATABASE_URL = url;
  await import("../src/server/main.ts");
}
