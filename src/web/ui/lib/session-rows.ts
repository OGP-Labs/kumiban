// SPDX-License-Identifier: FSL-1.1-MIT
// Agents page and Manage › Sessions: open sessions first, busiest first (Working, Listening, Idle); ended ones
// fold into one "N ended" row. v1.3.0: by `status` (1.2's `state`/`live` still read while a payload lacks it).
import { isOpen, sortByStatus } from "../../../shared/session-status.ts";
import type { StatusIn } from "../../../shared/session-status.ts";

export const splitSessions = <T extends StatusIn>(ss: T[]) => ({ open: sortByStatus(ss.filter(isOpen)), ended: ss.filter((x) => !isOpen(x)) });
