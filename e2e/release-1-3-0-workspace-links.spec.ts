// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: workspace short names in links. /w/<short-name>/…, old /app/… and ?ws=<uuid> links redirect, a
// renamed short name keeps its old links working, and a non-member sees the same not-found page as for no such name.
import { expect, test } from "@playwright/test";
import { board, team, uniq } from "./helpers.ts";

test("workspace links: rename the short name, then open an old link", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Short names", { prefix: "SNM" });
  const slug = (await owner.api.get(`/api/workspaces/${ws}`)).json.workspace.slug as string;
  expect(slug).toMatch(/^[a-z0-9-]{2,32}$/);
  const page = await owner.page();

  // an /app/… link lands on the /w/ form; a 1.2.0 ?ws=<uuid> link is not found since 1.3.2 (no uuid in web addresses)
  await page.goto(`/app/b/SNM?ws=${slug}`);
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/SNM$`));
  await page.goto(`/app/b/SNM?ws=${ws}`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/SNM$`));

  // Settings › Workspace › Short name: a live check, then save
  const fresh = uniq("acme").toLowerCase().slice(0, 30);
  await page.goto(`/w/${slug}?settings=workspace`);
  const field = page.getByRole("textbox", { name: "Short name", exact: true });
  await field.fill(fresh);
  await expect(page.getByText(new RegExp(`/w/${fresh}/decisions/D-16`))).toBeVisible();
  await page.getByRole("button", { name: "Save short name" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${fresh}`));

  // the old short name still opens the workspace, at the new address
  await page.goto(`/w/${slug}/b/SNM/short-names`);
  await expect(page).toHaveURL(new RegExp(`/w/${fresh}/b/SNM$`));
  await expect(page.locator(".colm").first()).toBeVisible();

  // someone else can't take the old name, and the check doesn't say whose it is
  const other = await team(browser);
  const chk = await other.owner.api.get(`/api/workspace-slugs/check?slug=${slug}`);
  expect(chk.json).toMatchObject({ ok: false, reason: "taken" });
  expect(JSON.stringify(chk.json)).not.toContain(ws);
  expect((await other.owner.api.patch(`/api/workspaces/${other.ws}`, { slug })).status).toBe(409);

  // a non-member: the same not-found page for a real short name as for one that doesn't exist
  const op = await other.owner.page();
  await op.goto(`/w/${fresh}/decisions`);
  const real = await op.getByRole("heading", { level: 1 }).innerText();
  await op.goto(`/w/${uniq("nobody").toLowerCase().slice(0, 30)}/decisions`);
  expect(await op.getByRole("heading", { level: 1 }).innerText()).toBe(real);
  expect((await other.owner.api.get(`/api/workspace-slugs/${fresh}`)).status).toBe(404);
});

test("workspace links: switching workspace changes the address", async ({ browser }) => {
  const { owner, ws, wsName } = await team(browser);
  const second = await owner.api.post("/api/workspaces", { name: `${wsName} Two`, title: "Product manager" });
  expect(second.status).toBe(201);
  const page = await owner.page();
  const first = (await owner.api.get(`/api/workspaces/${ws}`)).json.workspace.slug as string;
  await page.goto(`/w/${first}/decisions`);
  await page.getByRole("button", { name: /Switch workspace/ }).click();
  await page.getByRole("menuitemradio", { name: `${wsName} Two` }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${second.json.workspace.slug}$`));
});
