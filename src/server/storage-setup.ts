// SPDX-License-Identifier: FSL-1.1-MIT
// `npm run storage:setup`: with STORAGE=s3, create the bucket if it is missing and allow browsers at APP_URL to upload
// and download (CORS; replaces the bucket's existing CORS rules). Waits up to a minute for the store to come up. docker-compose.selfhost.yml runs it before the app.
import { S3Client, HeadBucketCommand, CreateBucketCommand, PutBucketCorsCommand } from "@aws-sdk/client-s3";
import { readEnv } from "./env.ts";
import { S3_COMPAT, S3_LIMITS } from "./storage.ts";

const env = readEnv();
const s3 = env.storage.s3;
if (env.storage.driver !== "s3" || !s3.bucket) { console.log("STORAGE is not s3; nothing to set up."); process.exit(0); }
const client = new S3Client({
  region: s3.region, forcePathStyle: s3.forcePathStyle, ...(s3.endpoint ? { endpoint: s3.endpoint } : {}),
  credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
  ...S3_LIMITS, ...S3_COMPAT,
});
const status = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

let ready = false;
for (let i = 0; i < 30 && !ready; i++) {
  try {
    await client.send(new HeadBucketCommand({ Bucket: s3.bucket }));
    ready = true;
  } catch (e) {
    if (status(e) === 404 || (e as Error).name === "NotFound") {
      await client.send(new CreateBucketCommand({ Bucket: s3.bucket }));
      console.log(`Created bucket ${s3.bucket}.`);
      ready = true;
    } else {
      if (i === 29) { console.error(`Storage at ${s3.endpoint || "AWS"} is not reachable:`, (e as Error).message); process.exit(1); }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
try {
  await client.send(new PutBucketCorsCommand({ Bucket: s3.bucket, CORSConfiguration: { CORSRules: [
    { AllowedOrigins: [env.appUrl], AllowedMethods: ["GET", "PUT", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3600 },
  ] } }));
  console.log(`Bucket ${s3.bucket} is ready; browsers at ${env.appUrl} may upload and download.`);
} catch (e) {
  console.warn(`Bucket ${s3.bucket} is ready, but setting CORS failed (${(e as Error).message}). Some stores (Supabase Storage) have no CORS API; run \`npm run storage:check\` to see whether browsers at ${env.appUrl} can upload and download.`);
}
