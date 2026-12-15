// SPDX-License-Identifier: FSL-1.1-MIT
// First run: the server's database is empty, so create the owner account (POST /api/setup) every spec can sign in as.
import { request } from "@playwright/test";
import { BASE, OWNER, PASSWORD } from "./helpers.ts";

export default async function globalSetup() {
  const r = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE, "x-forwarded-for": "198.51.100.1" } });
  const res = await r.post("/api/setup", { data: { name: OWNER.name, email: OWNER.email, password: PASSWORD, workspace: OWNER.workspace } });
  if (res.status() !== 201) throw new Error(`setup failed: ${res.status()} ${await res.text()}`);
  await r.dispose();
}
