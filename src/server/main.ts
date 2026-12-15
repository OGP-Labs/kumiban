// SPDX-License-Identifier: FSL-1.1-MIT
// Start the v1 server: migrations run on start, then it listens on PORT (the wiring is in src/server/start.ts).
import { connect } from "./db/index.ts";
import { readEnv } from "./env.ts";
import { start } from "./start.ts";

const env = readEnv(); // configuration errors stop the process before the database is touched

if (!env.database.url) { console.error("DATABASE_URL is not set (see .env.example)"); process.exit(1); }
await start(await connect(env.database), env);
