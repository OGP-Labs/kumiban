// SPDX-License-Identifier: FSL-1.1-MIT
// Copy card (prototype dupCard): the copy goes into the board's cards right after the original, once. A live update
// can bring the copy before the copy request answers, so one already there is replaced, never added twice. Until the
// board reloads, the copy shows the original's counts and no agents.
import type { Card } from "../../integration/types.ts";

export function withCopy(cards: Card[], copy: Card, fromId: string): Card[] {
  const from = cards.find((k) => k.id === fromId);
  const made: Card = { ...copy, counts: copy.counts ?? from?.counts, agentIds: copy.agentIds ?? [] };
  const rest = cards.filter((k) => k.id !== copy.id);
  const at = rest.findIndex((k) => k.id === fromId);
  return at < 0 ? [...rest, made] : [...rest.slice(0, at + 1), made, ...rest.slice(at + 1)];
}
