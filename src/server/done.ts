// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.0 (D-29): one "done" for cards: marked done, or in its board's last live list (positions sort in C
// collation, as everywhere). The session holds (the card face, the Agents page, "Being worked on by"), list_my_cards,
// hello's open cards and Home's "Cards that need you" all use it; src/shared/boards.ts cardDone is the same rule for the web.
import { and, eq, sql } from "drizzle-orm";
import { cards, lists } from "./db/schema.ts";

export const inLastList = () => sql`not exists (select 1 from ${lists} l2 where l2.board_id = ${cards.boardId} and l2.archived_at is null and l2.deleted_at is null and l2.position collate "C" > (select l1.position from ${lists} l1 where l1.id = ${cards.listId}) collate "C")`;
export const cardNotDone = () => and(eq(cards.done, false), sql`not (${inLastList()})`);
