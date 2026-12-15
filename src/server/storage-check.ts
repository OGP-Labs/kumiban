// SPDX-License-Identifier: FSL-1.1-MIT
// `npm run storage:check`: with STORAGE=s3, upload, download and remove one small file the way a browser at APP_URL
// would, and say whether the store does what Kumiban needs. Exits 1 when a required check fails.
import { readEnv } from "./env.ts";
import { s3Storage } from "./storage.ts";
import { runStorageCheck } from "./storage-check-run.ts";

const env = readEnv();
if (env.storage.driver !== "s3" || !env.storage.s3.bucket) { console.log("STORAGE is not s3; nothing to check."); process.exit(0); }
const results = await runStorageCheck({ storage: s3Storage(env.storage.s3), appUrl: env.appUrl });
for (const r of results) console.log(`${r.ok ? "ok  " : r.required ? "FAIL" : "note"}  ${r.name}: ${r.detail}`);
const failed = results.filter((r) => !r.ok && r.required);
console.log(failed.length ? `\n${failed.length} check(s) failed for bucket ${env.storage.s3.bucket}.` : `\nBucket ${env.storage.s3.bucket} works for ${env.appUrl}.`);
process.exit(failed.length ? 1 : 0);
