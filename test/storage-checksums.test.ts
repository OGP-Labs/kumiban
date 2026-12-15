// SPDX-License-Identifier: FSL-1.1-MIT
// Signed upload links carry no SDK checksum: the browser sends the file's bytes, so a checksum signed over an empty
// body (the AWS SDK's default since 3.729) would make every upload fail, and many S3-compatible stores reject it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readEnv } from "../src/server/env.ts";
import { s3Storage, S3_COMPAT } from "../src/server/storage.ts";

test("signed upload and download links carry no SDK checksum parameters", async () => {
  const s = s3Storage(readEnv({ STORAGE: "s3", S3_BUCKET: "kumiban", S3_ENDPOINT: "http://minio:9000", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" }).storage.s3);
  const up = (await s.uploadUrl("a/b", { mime: "image/png", size: 10 })).url;
  assert.doesNotMatch(up, /x-amz-checksum|x-amz-sdk-checksum-algorithm/i);
  const down = await s.downloadUrl("a/b", { mime: "image/png", fileName: "b.png" });
  assert.doesNotMatch(down, /x-amz-checksum|x-amz-sdk-checksum-algorithm|x-amz-checksum-mode/i);
});

test("S3 clients compute and validate checksums only when the operation requires it", () => {
  assert.equal(S3_COMPAT.requestChecksumCalculation, "WHEN_REQUIRED");
  assert.equal(S3_COMPAT.responseChecksumValidation, "WHEN_REQUIRED");
});
