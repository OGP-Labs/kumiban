// SPDX-License-Identifier: FSL-1.1-MIT
// §14 billing rows: skipped while billing waits (BILLING_ENABLED=false hides all billing UI and limits, CHANGELOG
// build instructions). They need Stripe test mode and its webhooks; add them when billing is built.
import { test } from "@playwright/test";

const why = "billing is off in v1 (BILLING_ENABLED=false); needs Stripe test mode";
test.skip("a Free workspace can't create a 4th board; upgrading unlocks it within seconds", () => { void why; });
test.skip("billing scenarios 1-12 (§6b) against Stripe test mode, late and duplicate webhooks", () => { void why; });
test.skip("only owner/admins see billing; only the owner cancels; members see Ask to upgrade", () => { void why; });
test.skip("after moving to Free, writes to read-only boards fail for people and agents", () => { void why; });
