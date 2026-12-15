// SPDX-License-Identifier: FSL-1.1-MIT
// npm run docs:notifications (1.10.1): writes the notification table (test/notification-table.ts, the rows the
// golden tests check) into SPEC.md's "Notification engine" section, between its markers.
import fs from "node:fs";
import { withSpecTable } from "../test/notification-table.ts";

const path = new URL("../SPEC.md", import.meta.url);
const before = fs.readFileSync(path, "utf8"), after = withSpecTable(before);
if (after !== before) fs.writeFileSync(path, after);
console.log(after === before ? "SPEC.md: the notification table is up to date" : "SPEC.md: notification table written");
