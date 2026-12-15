// SPDX-License-Identifier: FSL-1.1-MIT
// Search › Recent (SPEC §11d item 8): opening a board, card, decision or chat puts it at the top of this person's list
// in this workspace. Stored on the server (POST /workspaces/:id/recent), so it is per person and per workspace and
// never shared. Fire and forget: a failure only means it doesn't show in Recent.
import { post } from "./api.ts";
import { UUID_RE as UUID } from "../../shared/ids.ts";

export type RecentKind = "board" | "card" | "decision" | "chat";

export function rememberOpen(wsId: string | undefined, kind: RecentKind, id: string | null | undefined): void {
  if (!wsId || !id || !UUID.test(id)) return;
  void post(`/workspaces/${wsId}/recent`, { kind, id }).catch(() => undefined);
}
