// SPDX-License-Identifier: FSL-1.1-MIT
// Runs notification delivery inside the server process: pending email/Slack every 30 s, reminders every 5 min, and
// unsubscribe tokens older than a year are dropped daily. Safe with several processes: rows are claimed with
// FOR UPDATE SKIP LOCKED (deliver.ts), and reminders are kept to once an hour by the timestamps they write.
// Each part calls its handler (src/server/handlers.ts). deliver: false or prune: false leave that part to Inngest.
import type { Deps } from "../http.ts";
import { handlers } from "../handlers.ts";
import { safeError } from "../observe.ts";

type D = Pick<Deps, "db" | "env" | "mailer" | "slack" | "now">;
export function startNotifications(d: D, o: { everyMs?: number; remindEveryMs?: number; deliver?: boolean; prune?: boolean } = {}) {
  const deliver = o.deliver ?? true, prune = o.prune ?? true;
  let busy = false, lastRemind = 0, lastPrune = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = d.now();
      if (deliver) await handlers.notifications(d, now);
      if (deliver && now.getTime() - lastRemind >= (o.remindEveryMs ?? 5 * 60e3)) { lastRemind = now.getTime(); await handlers.reminders(d, now); }
      if (prune && now.getTime() - lastPrune >= 86400e3) { lastPrune = now.getTime(); await handlers["unsubscribe-prune"](d, now); }
    } catch (e) { console.error(JSON.stringify({ level: "error", msg: "notification sweep failed", error: safeError(e) })); }
    finally { busy = false; }
  };
  const t = setInterval(() => void tick(), o.everyMs ?? 30e3);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
