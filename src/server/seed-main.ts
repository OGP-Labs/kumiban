// SPDX-License-Identifier: FSL-1.1-MIT
// `npm run seed`: add the fictional Northwind Labs demo workspace to DATABASE_URL (runs migrations first).
// Refuses NODE_ENV=production. Safe to run twice: the second run changes nothing.
import { connect } from "./db/index.ts";
import { readEnv } from "./env.ts";
import { DEMO_PASSWORD, assertSeedAllowed, demoEmail, seedDemo } from "./seed.ts";

try { assertSeedAllowed(process.env.NODE_ENV); } catch (e) { console.error((e as Error).message); process.exit(1); }
const env = readEnv();
if (!env.database.url) { console.error("DATABASE_URL is not set (see .env.example)"); process.exit(1); }
const { db, close } = await connect(env.database);
try {
  const r = await seedDemo(db, new Date());
  if (!r) console.log("The demo workspace is already there; nothing changed.");
  else console.log(`Added Northwind Labs. Sign in as ${r.owner} (owner), ${demoEmail("ana")} (admin), ${demoEmail("priya")} (member) or ${demoEmail("lena")} (guest); password ${DEMO_PASSWORD}`);
} finally { await close(); }
