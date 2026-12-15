// SPDX-License-Identifier: FSL-1.1-MIT
// npm run db:generate -- add_cards
// Writes drizzle/<NNNN>_<name>.sql from src/server/db/schema.ts. Every migration gets a name that says what it does
// (like Django or Alembic), never drizzle-kit's random words.
import { spawnSync } from "node:child_process";

const name = process.argv[2];
if (!name || !/^[a-z][a-z0-9_]{2,59}$/.test(name)) {
  console.error("Name the migration after what it changes, in lowercase with underscores:\n  npm run db:generate -- add_cards");
  process.exit(1);
}
const r = spawnSync("npx", ["drizzle-kit", "generate", "--name", name], { stdio: "inherit" });
process.exit(r.status ?? 1);
