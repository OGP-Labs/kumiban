// SPDX-License-Identifier: FSL-1.1-MIT
// People and agents on a card (SPEC §11e item 11): the card face's avatar stack and the People picker's rows and copy.
// Pure, so tests can use it.

type Named = { id: string; name: string };

// card face: the owner, then up to 2 people and "+n", then up to 2 agents and "+n" (DECISIONS 2026-12-11)
export const FACE_MAX = 2;

export const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

// the @ picker's sub-line for a person (prototype menOptions): "Guest", else the job title, else the role
const ROLE_WORD = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" } as const;
export const mentionSub = (p: { guest?: boolean; role?: keyof typeof ROLE_WORD; title?: string | null }) => (p.guest ? "Guest" : p.title || (p.role ? ROLE_WORD[p.role] : ""));

export interface FaceStack<P, A> { owner: P | null; people: P[]; peopleMore: P[]; agents: A[]; agentsMore: A[]; title: string }

// agents working on the card now come first, so their ring is never hidden behind "+n"
export function faceStack<P extends Named, A extends Named & { wk?: boolean }>(owner: P | null, people: P[], agents: A[]): FaceStack<P, A> {
  const ppl = people.filter((p) => p.id !== owner?.id);
  const ags = [...agents.filter((a) => a.wk), ...agents.filter((a) => !a.wk)];
  // the tooltip lists everyone: "Ana Ruiz (owner), Marek Novak, …"
  const title = [owner ? `${owner.name} (owner)` : "", ...ppl.map((p) => p.name), ...ags.map((a) => `${a.name}${a.wk ? " (working)" : ""}`)].filter(Boolean).join(", ");
  return { owner, people: ppl.slice(0, FACE_MAX), peopleMore: ppl.slice(FACE_MAX), agents: ags.slice(0, FACE_MAX), agentsMore: ags.slice(FACE_MAX), title };
}

// the picker: everyone who can see the board except the owner, filtered by the search box, with a checkmark when on the card
export function pickerRows<P extends Named>(people: P[], ownerId: string | null, on: string[], q: string): { p: P; on: boolean }[] {
  const s = q.trim().toLowerCase();
  return people.filter((p) => p.id !== ownerId && (!s || p.name.toLowerCase().includes(s))).map((p) => ({ p, on: on.includes(p.id) }));
}

export const peopleCopy = {
  title: "People on this card",
  search: "Find a person",
  canSee: (board: string) => `Can see ${board}`,
  note: "People get this card’s comments and decision notes, like the owner.",
  add: (n: number) => (n ? "Add" : "Add people"),
  added: (name: string) => `${firstName(name)} added. They get this card’s comments and decisions.`,
  removed: (name: string, ref: string) => `${firstName(name)} removed from ${ref}`,
  none: (q: string) => (q.trim() ? "No one by that name can see this board." : "No one else can see this board."),
};
