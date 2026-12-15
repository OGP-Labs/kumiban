// SPDX-License-Identifier: FSL-1.1-MIT
// Avatars (prototype components/avatars.js): people, agents and the workspace square.

// people are round; an agent with an uploaded picture (picture set) shows it in the agent's rounded square
// `agent` draws the prototype's agent chip (.ag): a rounded square in the neutral agent colours. Initials follow the
// prototype's avatar classes (.s22 9, 26 10, .s30 11, .s36 12, .s56 17 px); other sizes take 40%.
export const INITIALS: Record<number, number> = { 22: 9, 26: 10, 30: 11, 36: 12, 56: 17 };
export function Avatar({ u, size = 26, agent }: { u: { initials: string; avatarColor: string; name?: string; picture?: string | null }; size?: number; agent?: boolean }) {
  if (u.picture) return <span className="av agent" style={{ width: size, height: size }} aria-hidden="true"><img className="agpic" src={u.picture} alt="" /></span>;
  const fontSize = INITIALS[size] ?? Math.round(size * 0.4);
  return agent
    ? <span className="av agent" style={{ width: size, height: size, fontSize }} aria-hidden="true">{u.initials}</span>
    : <span className="av" style={{ background: u.avatarColor, width: size, height: size, fontSize }} aria-hidden="true">{u.initials}</span>;
}
export function WsSquare({ w, big }: { w: { name: string; color: string }; big?: boolean }) {
  return <span className={`wsq${big ? " big" : ""}`} style={{ background: w.color }} aria-hidden="true">{(w.name.trim()[0] ?? "?").toUpperCase()}</span>;
}
