// SPDX-License-Identifier: FSL-1.1-MIT
// @mentions, one place for both parsers (1.9.0). Their rules still differ on purpose: people match by full or
// first name (src/server/decisions.ts mentioned), agents by full name only (src/server/agent-mentions.ts), since many
// agents share a first word ("Claude Code · …"). Decided 2026-12-13: the two rules stay; SPEC §5 "Mentions".
export { mentioned as mentionedPeople } from "./decisions.ts";
export { mentionedAgents } from "./agent-mentions.ts";
