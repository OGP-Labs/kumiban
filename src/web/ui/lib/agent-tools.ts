// SPDX-License-Identifier: FSL-1.1-MIT
// The connect wizard's tool list and the Kumiban plugin's commands. Pure, so
// test/release-1-8-0.test.ts checks the list against the server's tools.

// prototype TOOL_GROUPS: every tool, grouped by what it's for. The prototype's
// "playbook" is a resource, not a tool, so it is left out; list_cards (1.6.1) is in Cards.
export const TOOL_GROUPS: [string, [string, string][]][] = [
  ["Session", [["hello", "Starts a session: its repository, branch and task. Returns its board, memory and inbox"]]],
  ["Cards", [["list_my_cards", "Cards this agent is on: list, due date, checklist progress"], ["list_cards", "Every card on one board, in board order"], ["get_card", "One card: description, people, checklists, comments, files and links"], ["create_card", "Add a card, with checklist items and links"], ["update_card", "Move or edit a card; tick, add or edit checklist items"], ["copy_card", "Copy a card, like a person’s Copy card"], ["set_working", "Say which card it works on now, with a short note"], ["upload_file", "Attach a file to a card"], ["delete_attachment", "Delete a file it uploaded"]]],
  ["Comments", [["add_comment", "Comment on a card"], ["update_comment", "Edit one of its own comments"], ["delete_comment", "Delete one of its own comments"]]],
  ["Decisions", [["ask_person", "Ask a person to decide, with options, its pick, files and links"], ["get_decision", "Check or wait for an answer"], ["update_decision", "Withdraw or close one of its questions"]]],
  ["Chat", [["read_messages", "Its inbox: chat messages, answers, comments and mentions"], ["send_message", "Reply in chat, or message a person who shares a board with it"], ["reply_progress", "Say in one line what it’s doing while a reply takes a while"]]],
  ["Memory", [["list_memories", "Your team’s rules, conventions, lessons and facts"], ["get_memory", "One memory entry"], ["propose_memory", "Suggest an entry for a person to approve"]]],
  ["Lists and labels · needs “Edit lists and labels”", [["create_list", "Add a list"], ["rename_list", "Rename a list"], ["move_list", "Move a list"], ["archive_list", "Archive a list"], ["sort_list", "Sort a list"], ["move_list_cards", "Move every card in a list to another list"], ["create_label", "Add a label"], ["rename_label", "Rename or recolour a label"], ["update_board", "Edit the board’s description"]]],
  ["Other", [["propose_board", "Ask its owner to create a board for its repository"], ["report_limit", "Say a spending limit where it runs stopped it"], ["report_usage", "Report the tokens it used, for cost per card (Pro)"]]],
];
export const TOOL_N = TOOL_GROUPS.reduce((n, [, l]) => n + l.length, 0);

// prototype pushStep: the Kumiban plugin's two commands; the repository is SOURCE_URL's
export const pluginRepo = (sourceUrl: string) => sourceUrl.replace(/^https:\/\/github\.com\//, "").replace(/\/+$/, "");
export const pluginCode = (sourceUrl: string) => `/plugin marketplace add ${pluginRepo(sourceUrl)}\n/plugin install kumiban@kumiban`; // 1.21.0: removing the direct entry is said once, in the line under the code
