// SPDX-License-Identifier: FSL-1.1-MIT
// Memory values the server enforces and the web app shows (SPEC §6.2d).

// the order everywhere (SPEC §11g item 10): the type select, the type chips, hello
export const MEMORY_TYPES = ["rule", "convention", "lesson", "feedback", "fact", "preference"] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];
export const TITLE_MAX = 120, WHY_MAX = 400; // the prototype's entry form
