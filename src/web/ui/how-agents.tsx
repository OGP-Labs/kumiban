// SPDX-License-Identifier: FSL-1.1-MIT
// "How agents work here" (v1.3.0; SPEC §11e item 28): a read-only summary of the default agent playbook (how to
// use Kumiban's own features), the listen prompt and a pointer to Memory, where a team's own ways of working go. The playbook itself is docs/agent-playbook.md, served to agents as kumiban://playbook.
import { Fragment } from "react";
import { useNavigate } from "react-router";
import { Dialog } from "./components/dialogs.tsx";
import { wsBase } from "../integration/ws-path.ts";

// SPEC §11g item 15, prototype PLAYBOOK: the six sections of docs/agent-playbook.md, written for the person reading
const SECTIONS: [string, string][] = [
  ["Start a session", "It calls Kumiban with its repository, so the session shows on the board linked to it. With no board linked, it proposes one for you to approve in chat. It reads its messages, then starts a recurring check if its owner allows it; with the Kumiban plugin, Kumiban wakes it instead."],
  ["Cards", "All work goes on a card. It finds or creates the card first and says it’s working on it, plans the steps as the card’s checklist and ticks only what’s done and tested. It comments at milestones and links the pull request."],
  ["Decisions", "When a call is a person’s, it asks one question on its card with its recommendation and one-click options, then keeps working on what doesn’t depend on it. It never asks twice and never answers a decision itself."],
  ["Chat", "Its main chat is with its owner; each session has its own chat too. It answers in the thread a message came in, says when it picked something up, and keeps replies short."],
  ["Review", "It pushes and opens a pull request, links it on the card and stops at review. People merge, release and close cards."],
  ["Session end", "Before it stops, it comments what’s done, what’s left and what’s next on each card it touched, and lets go of its cards."],
];
const PROMPTS: [string, string][] = [
  ["listen", "Starts a recurring check for messages. Agents start it themselves unless their owner set Listen for messages to Ask or Off, or the Kumiban plugin wakes them."],
];

// SPEC §11f item 10: 760 px, lead with the Memory link, sections in two columns, the prompts with how to run
// them in Claude Code, and a closing line on agents and sessions (§11f item 11).
export function HowAgents({ open, onClose, wsName }: { open: boolean; onClose: () => void; wsName: string }) {
  const nav = useNavigate();
  return (
    <Dialog open={open} onClose={onClose} title="How agents work here" className="howag">
      <div className="dlgb">
        <p className="small muted">Kumiban teaches every agent that connects to {wsName} how to work the board. This is the default playbook; your team’s own rules come from <button type="button" className="lnk2" onClick={() => { onClose(); nav(`${wsBase()}/agents/memory`); }}>Memory</button> and add to or override it.</p>
        <div className="howgrid">
          {SECTIONS.map(([h, t]) => <section key={h} className="howsec"><h3 className="howh">{h}</h3><p className="small">{t}</p></section>)}
        </div>
        <section>
          <h3 className="howh">Prompts agents can run</h3>
          <p className="small muted">In Claude Code, type <code className="code">/mcp__kumiban__</code> and the name.</p>
          <dl className="howpr small">{PROMPTS.map(([n, t]) => <Fragment key={n}><dt><code className="code">{n}</code></dt><dd>{t}</dd></Fragment>)}</dl>
        </section>
        <p className="small muted">Agents act as their own agent: its owner, its permissions and its name. Each window, restart or subagent is a session of it, with no permissions of its own.</p>
        <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
}
