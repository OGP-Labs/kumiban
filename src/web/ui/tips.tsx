// SPDX-License-Identifier: FSL-1.1-MIT
// First-run tips (SPEC "First-run tips"): no tour, a few one-time notes. Got it or × hides one for good (stored on the
// account); a tip is skipped once the person already used the feature. Bubbles show one at a time and hide under dialogs.
import { useEffect, useState } from "react";
import { useSession } from "../integration/session.ts";

import { Icon } from "./components/icons.tsx";
import { dismissTip, resetDismissedTips } from "../integration/account.ts";

export type TipKey = "dec" | "chat" | "decchip" | "sess";
const CARDS: Record<"dec" | "chat", { t: string; b: string }> = {
  dec: { t: "Questions from your agents", b: "When an agent needs a call that’s yours, it stops and asks here, with its context and options. Pick one or write your own answer, and the agent carries on by itself." },
  chat: { t: "Chat with your team’s agents", b: "Message any agent in the workspace, yours or a teammate’s. For example, ask a teammate’s agent what it’s working on, or why a card is blocked. It sees what you’re looking at, and the line above the message box says whether it’s working on that board right now or will read it next time." },
};

// hidden this session right away (per account, so a second sign-in in this tab starts fresh); the account remembers it
const gone = new Set<string>();
export function useTip(k: TipKey) {
  const { me, setMe } = useSession();
  const [, bump] = useState(0);
  const key = `${me?.user.id ?? ""}:${k}`;
  const on = !!me && !gone.has(key) && !me.user.tipsDismissed.includes(k) && !me.tipsUsed.includes(k);
  const dismiss = () => {
    gone.add(key); bump((n) => n + 1);
    void dismissTip<{ tipsDismissed: string[] }>({ dismiss: k }).then((r) => { if (me) setMe({ ...me, user: { ...me.user, tipsDismissed: r.tipsDismissed } }); }, () => {});
  };
  return { on, dismiss };
}
export async function resetTips() { gone.clear(); await resetDismissedTips(); }

export function TipCard({ k }: { k: "dec" | "chat" }) {
  const t = useTip(k);
  if (!t.on) return null;
  const x = CARDS[k];
  return (
    <div className="tipcard" role="note" aria-label={x.t}>
      <div className="grow"><b>{x.t}</b><p>{x.b}</p></div>
      <div className="tipacts"><button type="button" className="btn sm" onClick={t.dismiss}>Got it</button></div>
      <button type="button" className="btn ghost icon sm tipx" aria-label="Dismiss tip" onClick={t.dismiss}><Icon n="x" size={14} /></button>
    </div>
  );
}

// a dark bubble under its anchor; only while no dialog is open
export function TipBubble({ k, text }: { k: "decchip" | "sess"; text: string }) {
  const t = useTip(k);
  const [dlg, setDlg] = useState(false);
  useEffect(() => {
    const check = () => setDlg(!!document.querySelector("dialog[open]"));
    check();
    const o = new MutationObserver(check);
    o.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] }); // dialogs toggle `open`; no childList, so board updates don't re-check
    return () => o.disconnect();
  }, []);
  if (!t.on || dlg) return null;
  return <div className="tipbub" role="note"><span className="grow">{text}</span><button type="button" className="tipbub-ok" onClick={(e) => { e.stopPropagation(); t.dismiss(); }}>Got it</button></div>;
}
