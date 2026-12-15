// SPDX-License-Identifier: FSL-1.1-MIT
// End-to-end tests for the SPEC §14 acceptance checklist: `npm run test:e2e`. Not part of `npm run test:v1` (those stay
// offline). Needs a throwaway Postgres database (E2E_DATABASE_URL, emptied on every run; "memory" for PGlite), a Mailpit for the emails
// (E2E_SMTP_URL / E2E_MAILPIT_URL) and the built web app (`npm run build:web`). See docs/testing.md.
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT || 8101);
export const baseURL = `http://127.0.0.1:${port}`;

// UI fidelity specs (e2e/fidelity-*.spec.ts) run only on demand: FIDELITY=1 runs them and nothing else, FIDELITY_AREA
// (shell, board, settings, pages, chat; "all" or unset for every area) only one area's. Without FIDELITY the default
// run leaves them out. CI: the `fidelity` job (.github/workflows/ci.yml), docs/testing.md.
const fidelity = process.env.FIDELITY === "1";
const area = process.env.FIDELITY_AREA && process.env.FIDELITY_AREA !== "all" ? process.env.FIDELITY_AREA : null;
if (area && !/^[a-z]+$/.test(area)) throw new Error(`FIDELITY_AREA: unknown area "${area}"`);
const FIDELITY_SPECS = /fidelity-[^/]*\.spec\.ts$/;
// The measured design check (e2e/design-check-*.spec.ts, docs/design-check.md) likewise: DESIGN_CHECK=1 runs only it,
// DESIGN_CHECK_AREA one area. DESIGN_CHECK_STRICT=1 fails on any difference not on e2e/design-check-allow.json (CI runs
// it strict); otherwise it only reports.
const designCheck = process.env.DESIGN_CHECK === "1";
const dcArea = process.env.DESIGN_CHECK_AREA && process.env.DESIGN_CHECK_AREA !== "all" ? process.env.DESIGN_CHECK_AREA : null;
if (dcArea && !/^[a-z]+$/.test(dcArea)) throw new Error(`DESIGN_CHECK_AREA: unknown area "${dcArea}"`);
const DESIGN_CHECK_SPECS = /design-check-[^/]*\.spec\.ts$/;
const only = designCheck
  ? { testMatch: dcArea ? new RegExp(`design-check-${dcArea}\\.spec\\.ts$`) : DESIGN_CHECK_SPECS }
  : fidelity
    ? { testMatch: area ? new RegExp(`fidelity-${area}\\.spec\\.ts$`) : FIDELITY_SPECS }
    : { testIgnore: [FIDELITY_SPECS, DESIGN_CHECK_SPECS] };
// E2E_DATABASE_URL=memory: in-memory Postgres, and without E2E_SMTP_URL the emails stay in memory (e2e/server.ts)
const memoryDb = process.env.E2E_DATABASE_URL === "memory";

export default defineConfig({
  testDir: "e2e",
  ...only,
  // Playwright empties its output folder on every run; the design check keeps test-results/design-check/ across runs
  // of one area at a time, so its own run output goes one level down
  ...(designCheck ? { outputDir: "test-results/playwright" } : {}),
  fullyParallel: false,
  workers: 1, // one server and one database: specs run one after another
  retries: process.env.CI ? 1 : 0,
  timeout: 60e3,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]] : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: {
    command: "node e2e/server.ts",
    url: `${baseURL}/health`,
    reuseExistingServer: false,
    timeout: 120e3,
    stdout: "pipe",
    env: {
      E2E_DATABASE_URL: process.env.E2E_DATABASE_URL ?? "",
      PORT: String(port),
      APP_URL: baseURL,
      ALLOW_SIGNUP: "true",
      SMTP_URL: process.env.E2E_SMTP_URL || (memoryDb ? "" : "smtp://127.0.0.1:1025"),
      STORAGE: "local",
      DATA_DIR: process.env.E2E_DATA_DIR || "e2e-data",
      LOG_REQUESTS: "false",
      WEBHOOK_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"), // test-only key, generated so no key-like literal is committed
      RATE_LIMIT_API_PER_MIN: "100000",
      RATE_LIMIT_AGENT_PER_MIN: "100000",
      RATE_LIMIT_AGENT_IP_PER_MIN: "100000",
    },
  },
});
