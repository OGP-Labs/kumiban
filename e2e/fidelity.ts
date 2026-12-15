// SPDX-License-Identifier: FSL-1.1-MIT
// Shared by the fidelity specs (e2e/fidelity-*.spec.ts): run one capture step, and if it fails, note the skip and go
// on. Playwright's list reporter doesn't print a passing test's console, so every skip is also written to
// test-results/fidelity/<area>/skips-<test>.txt (in the CI artifact) and added to the test's annotations.
import fs from "node:fs";
import path from "node:path";
import { test } from "@playwright/test";

export function fidelitySkips(area: string) {
  const out = path.resolve("test-results/fidelity", area);
  return async function capture(label: string, fn: () => Promise<void>) {
    try { await fn(); } catch (e) {
      const line = `fidelity skip: ${area}: ${label}: ${e instanceof Error ? e.message.split("\n")[0] : String(e).split("\n")[0]}`;
      console.log(line);
      test.info().annotations.push({ type: "fidelity-skip", description: line });
      fs.mkdirSync(out, { recursive: true });
      fs.appendFileSync(path.join(out, `skips-${test.info().title.split(":")[0]!.replace(/[^\w.-]+/g, "-")}.txt`), `${line}\n`);
    }
  };
}
