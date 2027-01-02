import { expect, test, type Page } from "@playwright/test";

const signIn = async (page: Page, role = "engineer") => {
  await page.goto("/");
  await page.getByLabel("Username").fill(role); await page.getByLabel("Password").fill("Correct-Horse-9");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "What is on record" })).toBeVisible();
};
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), page.url()).toBeLessThanOrEqual(0);

test("search 03.LA001 shows the documented record and its actions", async ({ page }) => {
  await signIn(page, "viewer");
  await page.getByLabel("Search all records").fill("03.LA001"); await page.getByRole("button", { name: "Search" }).click();
  const hit = page.getByRole("main").getByRole("listitem").filter({ hasText: "row 3155" });
  for (const s of ["UT-MDP", "UT-DPG.3", "XGB · 4 × 35 mm² + 10 mm² PE", "80 A", "Device type not verified", "OK, >142 MΩ", "01/09/2026", "Historical insulation test", "not verified"]) await expect(hit).toContainText(s);
  for (const [role, name] of [["link", "View source panel"], ["link", "View destination"], ["button", "Electrical details"], ["button", "Test history"]] as const) await expect(hit.getByRole(role, { name })).toBeVisible();
  await hit.getByRole("button", { name: "Electrical details" }).click();
  const d = page.getByRole("dialog");
  await expect(d).toContainText("They do not describe the present condition"); await expect(d).toContainText("4c35 mm² XGB rm Green / PE 10mm²"); await expect(d).toContainText("G3155");
  await expect(d.getByRole("button", { name: "Edit this circuit" })).toHaveCount(0);
});

test("navigate UT-MDP to UT-DPG.3 and back; exactly four tabs", async ({ page }) => {
  await signIn(page); await page.goto("/equipment/UT-MDP?tab=electrical");
  await expect(page.getByRole("tab")).toHaveText(["Overview", "Electrical", "Diagnosis", "Records"]);
  const net = page.getByTestId("network"); await expect(net).toContainText("03.LA001"); await expect(page.getByText("not live switching state")).toBeVisible();
  await net.getByText("UT-DPG.3").click(); await expect(page).toHaveURL(/UT-DPG\.3\?tab=electrical/); await expect(page.getByRole("heading", { level: 1 })).toHaveText("UT-DPG.3");
  await page.getByTestId("network").getByText("UT-MDP").click(); await expect(page.getByRole("heading", { level: 1 })).toHaveText("UT-MDP");
});

test("unknown and unverified locations are stated", async ({ page }) => {
  await signIn(page); await page.goto("/equipment/IN-UP"); await expect(page.getByText("No location is documented for IN-UP")).toBeVisible();
  await page.goto("/equipment/UT-DPG.3"); await expect(page.getByText("Nobody has confirmed it on site yet")).toBeVisible();
});

test("an electrician can report a fault, a viewer cannot", async ({ page }) => {
  await signIn(page, "electrician"); await page.goto("/equipment/UT-DPG.3?tab=diagnosis");
  await expect(page.getByText("apply lockout/tagout")).toBeVisible();
  await page.getByLabel("Symptom").selectOption("no_power"); await expect(page.getByText("No approved guidance exists")).toBeVisible();
  await page.getByLabel("Observations").fill("Panel dark"); await page.getByLabel("Measured quantity").fill("U L1-L2"); await page.getByLabel("Value").fill("0"); await page.getByLabel("Unit").fill("V");
  await page.getByRole("button", { name: "Save fault report" }).click(); await expect(page.getByText("Measurements need a site authorization")).toBeVisible();
  await page.getByLabel("Work permit or LOTO reference").fill("PTW-7"); await page.getByRole("button", { name: "Save fault report" }).click(); await expect(page.getByText("Fault report saved.")).toBeVisible();
  await page.getByText("Update", { exact: true }).first().click();
  await page.getByLabel("Add a photograph").first().setInputFiles({ name: "panel.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
  await expect(page.getByText("Photograph sent for approval.")).toBeVisible();
  await page.context().clearCookies(); await signIn(page, "viewer"); await page.goto("/equipment/UT-DPG.3?tab=diagnosis"); await expect(page.getByText("2. Check what is documented")).toBeVisible(); await expect(page.getByText("4. Record what you found")).toHaveCount(0);
});

for (const width of [320, 1440]) test(`a fault report names the machine or feeder it is about at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "electrician"); const note = `Alarm on one machine ${width}`;
  const label = await page.evaluate(async (note) => {
    const h = { "x-requested-with": "utilitytech", "content-type": "application/json" }, get = (u: string) => fetch(`/api${u}`, { headers: h }).then((r) => r.json());
    const e = await get("/equipment/UT-DPG.3"), c = (await get("/equipment/UT-DPG.3/circuits?limit=100")).items.find((x: any) => x.feederReference && x.destinationText);
    const r = await fetch("/api/fault-reports", { method: "POST", headers: h, body: JSON.stringify({ equipmentId: e._id, circuitId: c._id, symptom: "control_fault", observations: note }) });
    if (r.status !== 201) throw new Error(`HTTP ${r.status}`); return `${c.feederReference} · ${c.destinationText}`;
  }, note);
  for (const url of ["/faults", "/equipment/UT-DPG.3?tab=diagnosis"]) {
    await page.goto(url); const row = page.getByRole("listitem").filter({ hasText: note }); await expect(row).toContainText(label); await noOverflow(page);
    if (process.env.SHOT) { await row.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/fault-${url === "/faults" ? "list" : "panel"}-${width}.png` }); }
  }
});

test("engineer guidance reaches electricians only after approval", async ({ page }) => {
  await signIn(page); await page.goto("/equipment/UT-DPG.3?tab=diagnosis"); await page.getByLabel("Symptom").selectOption("overheating");
  await page.getByText("Write guidance for this symptom").click(); await page.getByLabel("Title").fill("Test guide"); await page.getByLabel("Source document or procedure").fill("Test procedure 1"); await page.getByLabel("Steps").fill("Check the permit\nInform the engineer");
  await page.getByRole("button", { name: "Save as draft" }).click(); await expect(page.getByText("Draft: Test guide")).toBeVisible(); await expect(page.getByText("No approved guidance exists")).toBeVisible();
  await page.getByRole("button", { name: "Approve guidance" }).click(); await expect(page.getByText("Recommendation from Test procedure 1")).toBeVisible();
});

const PAGES = ["/", "/search?q=03.LA001", "/equipment", "/equipment/UT-MDP", "/equipment/UT-MDP?tab=electrical", "/equipment/UT-DPG.3?tab=diagnosis", "/equipment/UT-DPG.3?tab=records", "/locations?building=UTB&zone=Y1&level=5.5", "/network", "/faults", "/documents", "/circuits", "/imports", "/admin"];
for (const part of [0, 1, 2]) test(`every page is usable at 320 px (part ${part + 1} of 3)`, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 }); await signIn(page, "administrator");
  for (const url of PAGES.filter((_, i) => i % 3 === part)) {
    const start = Date.now(); await page.goto(url); await expect(page.getByRole("heading", { level: 1 })).toBeAttached(); await page.waitForLoadState("networkidle"); await noOverflow(page); console.log(`${url} ${Date.now() - start} ms`);
  }
  if (part === 0) { await page.getByRole("button", { name: "Open menu" }).click(); await expect(page.getByRole("dialog").getByRole("link", { name: "Network" })).toBeVisible(); }
});

test("an administrator adds a user who can then sign in", async ({ page }) => {
  await signIn(page, "administrator"); await page.goto("/admin"); await page.getByText("Add a user").click();
  await page.getByLabel("Name", { exact: true }).fill("New Person"); await page.getByLabel("Username").fill("new.person"); await page.getByLabel("Initial password").fill("Correct-Horse-9");
  await page.getByRole("button", { name: "Add user" }).click(); await expect(page.getByText("new.person")).toBeVisible();
  await page.context().clearCookies(); await signIn(page, "new.person");
  await page.context().clearCookies(); await page.goto("/"); await page.getByLabel("Username").fill("new.person"); await page.getByLabel("Password").fill("wrong"); await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Username or password is incorrect")).toBeVisible();
});

for (const width of [320, 1280]) test(`network map at ${width} px: one row per panel, readable, feeder opens its circuit`, async ({ page }) => {
  await signIn(page, "viewer"); await page.setViewportSize({ width, height: 800 }); await page.goto("/network?root=UT-MDP");
  const net = page.getByTestId("network"), card = net.locator(".react-flow__node"); await expect(card.filter({ hasText: "UT-DPG.3" })).toContainText("03.LA001"); await page.waitForTimeout(300);
  const frame = (await net.boundingBox())!, boxes = await Promise.all((await card.all()).map(async (c) => (await c.boundingBox())!));
  expect(boxes.length).toBeGreaterThan(2);
  for (const [i, a] of boxes.entries()) {
    expect(a.x).toBeGreaterThanOrEqual(frame.x); expect(a.x + a.width).toBeLessThanOrEqual(frame.x + frame.width); expect(a.height).toBeGreaterThan(24);
    for (const b of boxes.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
  await net.getByRole("button", { name: "Open circuit 03.LA001 from UT-MDP to UT-DPG.3" }).click();
  await expect(page.getByRole("dialog")).toContainText("row 3155"); await expect(page).toHaveURL(/root=UT-MDP/);
});

test("Edit sits beside Not yet verified and lets an administrator add a feeder number", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 }); await signIn(page, "administrator"); await page.goto("/circuits"); await page.getByLabel("Filter circuits").selectOption("nofeeder");
  await page.getByRole("button", { name: "No reference" }).first().click(); const d = page.getByRole("dialog"); await expect(d.getByText("Not yet verified")).toBeVisible();
  await d.getByRole("button", { name: "Edit this circuit" }).click(); await expect(d.getByLabel("Feeder number")).toBeFocused(); await expect(d.getByLabel("Feeder number")).toBeInViewport({ ratio: 1 }); await d.getByLabel("Feeder number").fill("77.TEST"); await d.getByLabel("Reason or evidence").fill("Read from label");
  await d.getByRole("button", { name: "Save and mark verified" }).click(); await expect(d.getByRole("heading", { name: "77.TEST" })).toBeVisible(); await expect(d.getByText("Not yet verified")).toHaveCount(0);
  await page.goto("/equipment/UT-DPG.3?tab=electrical"); await page.getByRole("button", { name: "Edit this equipment" }).click(); await expect(d.getByLabel("Identifier")).toBeFocused(); await d.getByRole("button", { name: "Cancel" }).click(); await page.getByRole("tab", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Edit location" }).click(); await expect(page.getByLabel("Location code")).toBeFocused(); await expect(page.getByLabel("Location code")).toBeInViewport({ ratio: 1 });
  for (const role of ["electrician", "engineer"]) {
    await page.context().clearCookies(); await signIn(page, role); await page.goto("/equipment/UT-DPG.3"); await expect(page.getByText("Not yet verified").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0); await expect(page.getByText(/^Edit /)).toHaveCount(0);
  }
  await page.goto("/network?root=UT-MDP"); await page.getByRole("button", { name: "Open circuit 03.LA001 from UT-MDP to UT-DPG.3" }).click(); await expect(d.getByText("Add an insulation test")).toBeVisible(); await expect(d.getByText("Not yet verified")).toBeVisible(); await expect(d.getByText(/^Edit/)).toHaveCount(0);
});

for (const width of [320, 1280]) test(`outgoing circuits are on the network page at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/network?root=UT-DPG.3");
  const net = page.getByTestId("network"), list = page.getByTestId("outgoing"), d = page.getByRole("dialog");
  await expect(net.locator(".react-flow__node").filter({ hasText: "Pump room lighting" })).toContainText("F1"); await expect(net.locator(".react-flow__edge")).toHaveCount(4);
  await expect(list.getByRole("heading", { name: "Outgoing circuits (3)" })).toBeVisible(); await noOverflow(page);
  await list.getByLabel("Filter outgoing circuits").fill("heater"); await expect(list.getByRole("listitem")).toHaveCount(1); await expect(list.getByRole("heading")).toHaveText("Outgoing circuits (3)");
  await net.getByText("Pump room lighting").click(); await expect(d.getByRole("heading", { name: "F1" })).toBeVisible(); await expect(page).toHaveURL(/root=UT-DPG\.3/); await d.getByRole("button", { name: "Close" }).click();
  await net.getByText("UT-MDP").click(); await expect(page).toHaveURL(/root=UT-MDP/); await expect(list.getByLabel("Filter outgoing circuits")).toHaveValue(""); await expect(list).toContainText("03.LA001");
});

for (const width of [320, 1280]) test(`circuit lists show the line and the equipment, details open on demand at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/equipment/UT-MDP?tab=electrical");
  const row = page.getByTestId("outgoing").getByRole("listitem").filter({ hasText: "03.LA001" }), more = row.getByRole("button", { name: "Details of 03.LA001" });
  await expect(row).toContainText("UT-DPG.3"); await expect(more).toHaveAttribute("aria-expanded", "false"); for (const s of ["mm²", "80 A", "MΩ", "row "]) await expect(row).not.toContainText(s);
  await more.click(); await expect(more).toHaveAttribute("aria-expanded", "true"); for (const s of ["4 × 35 mm² + 10 mm² PE", "80 A", "OK", ">142 MΩ", "01/09/2026", "row "]) await expect(row).toContainText(s); await noOverflow(page);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/lines-${width}.png`, fullPage: true });
  await more.press("Enter"); await expect(row).not.toContainText("MΩ");
  await page.goto("/equipment/UT-DPG.3"); const by = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Details of 03.LA001" }) }); await expect(by).toContainText("UT-MDP"); await expect(by).not.toContainText("mm²");
  await by.getByRole("button", { name: "Details of 03.LA001" }).click(); await expect(by).toContainText(">142 MΩ"); await noOverflow(page);
  await by.getByRole("button", { name: "03.LA001", exact: true }).click(); await expect(page.getByRole("dialog").getByRole("heading", { name: "03.LA001" })).toBeVisible();
});

for (const width of [320, 1280]) test(`an administrator adds the load of a circuit without one, and search finds it, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/TR-DP9.4?tab=electrical");
  const load = `Conveyor C${width}`, row = page.getByTestId("outgoing").getByRole("listitem").filter({ has: page.getByRole("button", { name: `B${width}`, exact: true }) }), d = page.getByRole("dialog");
  await expect(row).toContainText("No destination recorded"); await noOverflow(page); await row.getByRole("button", { name: `Add load or panel to B${width}` }).click();
  await expect(d.getByRole("button", { name: "Save" })).toBeDisabled(); await d.getByLabel("Load or panel").fill("Heat"); await expect(d.locator("datalist option[value=Heater]")).toHaveCount(1);
  await d.getByLabel("Load or panel").fill(load); await d.getByLabel("Reason or evidence").fill("Label in the panel"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/load-form-${width}.png` });
  await d.getByRole("button", { name: "Save" }).click(); await expect(d).toHaveCount(0); await expect(row).toContainText(load); await expect(row.getByRole("button", { name: /Add load or panel/ })).toHaveCount(0); await noOverflow(page);
  const drawn = page.getByTestId("network").getByRole("button", { name: load, exact: true }); await expect(drawn).toBeVisible(); await expect(drawn).toHaveClass(/text-ok-text/);
  await expect(page.getByText("Green boxes are end loads")).toBeVisible();
  if (process.env.SHOT) { await page.getByTestId("network").screenshot({ path: `${process.env.SHOT}/green-${width}.png` }); await page.getByTestId("outgoing").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/load-list-${width}.png` }); }
  const edit = row.getByRole("button", { name: `Edit load or panel of B${width}` }); await edit.click(); await expect(d.getByLabel("Load or panel")).toHaveValue(load); await expect(d.getByLabel("Reason or evidence")).toHaveValue("Label in the panel"); await expect(d.getByRole("button", { name: "Save" })).toBeDisabled();
  await d.getByLabel("Load or panel").fill(`${load} B`); await d.getByRole("button", { name: "Save" }).click(); await expect(d).toHaveCount(0); await expect(row).toContainText(`${load} B`);
  await page.goto("/equipment/SYNC-9?tab=electrical"); await expect(page.getByRole("button", { name: "Edit load or panel of 02.BA001" })).toBeVisible(); await expect(page.getByRole("button", { name: "Edit load or panel of 01.BA001" })).toHaveCount(0); await expect(page.getByRole("button", { name: "Edit load or panel of 07.BA001" })).toHaveCount(0);
  await page.goto("/equipment/TR-DP9.4?tab=electrical"); const old = page.getByTestId("outgoing").getByRole("listitem").filter({ has: page.getByRole("button", { name: `W${width}`, exact: true }) }), name = `Load bank ${width}`;
  await old.getByRole("button", { name: `Edit load or panel of W${width}` }).click(); await expect(d).toContainText("The workbook says “Load bank”"); await d.getByLabel("Load or panel").fill(name); await d.getByLabel("Reason or evidence").fill("Label in the panel"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/edit-form-${width}.png` });
  await d.getByRole("button", { name: "Save" }).click(); await expect(d).toHaveCount(0); await expect(old).toContainText(name); await noOverflow(page); if (process.env.SHOT) { await old.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/edit-list-${width}.png` }); }
  await old.getByRole("button", { name: `W${width}`, exact: true }).click(); await expect(d).toContainText("The workbook says “Load bank”");
  await page.goto(`/search?q=C${width}`); await expect(page.getByRole("main")).toContainText(load); await noOverflow(page);
});
for (const width of [320, 1280]) test(`an administrator adds a circuit from a drawing and removes it again at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/BH-DP.3?tab=electrical");
  const list = page.getByTestId("outgoing"), d = page.getByRole("dialog"), feeder = `M${width}-F1`, load = `Dedusting fan ${width}`, row = list.getByRole("listitem").filter({ hasText: feeder });
  await list.getByRole("button", { name: "Add circuit" }).click(); await expect(d.getByRole("button", { name: "Save circuit" })).toBeDisabled(); await d.getByLabel("What does it feed?").selectOption("fan");
  await d.getByLabel("Feeder number").fill(feeder); await d.getByLabel("Load or panel").fill(load); await d.getByLabel("Cable type").fill("OLFLEX 130 H"); await d.getByLabel("Cable size").fill("4G2,5"); await d.getByLabel("Protective device type").selectOption("MOTOR_PROTECTION_SWITCH"); await d.getByLabel("Rating or setting (A)").fill("2,2-3,2"); await d.getByLabel("Reason or evidence").fill("Drawing, page 1");
  await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/add-circuit-${width}.png` });
  await d.getByRole("button", { name: "Save circuit" }).click(); await expect(d).toHaveCount(0); await expect(row).toContainText(load); await expect(page.getByTestId("network").getByRole("button", { name: load, exact: true })).toHaveClass(/text-ok-text/); await noOverflow(page);
  await row.getByRole("button", { name: `Details of ${feeder}` }).click(); await expect(row).toContainText("4 × 2.5 mm² (incl. PE)"); await expect(row).toContainText("2,2-3,2");
  await row.getByRole("button", { name: feeder, exact: true }).click(); await expect(d).toContainText("Not in the workbook"); await expect(d).toContainText("MOTOR PROTECTION SWITCH"); await d.getByRole("button", { name: "Remove circuit" }).click();
  const sure = page.getByRole("dialog", { name: `Remove circuit ${feeder}?` }); await sure.getByLabel("Reason or evidence").fill("Test"); await sure.getByRole("button", { name: "Remove", exact: true }).click(); await expect(page.getByRole("dialog")).toHaveCount(0); await expect(row).toHaveCount(0);
});
for (const width of [320, 1280]) test(`the network shows the voltage of a feeder, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/BH-DP.3?tab=electrical");
  const list = page.getByTestId("outgoing"), d = page.getByRole("dialog"), node = (t: string) => page.getByTestId("network").locator(".react-flow__node").filter({ hasText: t });
  const add = async (name: string, feeder: string, voltage: string) => { await list.getByRole("button", { name: "Add circuit" }).click(); await d.getByLabel("What does it feed?").selectOption("motor"); await d.getByLabel("Feeder number").fill(feeder); await d.getByLabel("Load or panel").fill(name); await d.getByLabel("Voltage").fill(voltage); await d.getByLabel("Reason or evidence").fill("Drawing"); await d.getByRole("button", { name: "Save circuit" }).click(); await expect(d).toHaveCount(0); };
  await add(`Volt ${width}`, `V${width}`, "400"); await add(`Long ${width}`, `UB04 / +12.RA001 / 03.MB001-${width}`, "230 V"); await add(`Unknown ${width}`, `N${width}`, "");
  await expect(node(`Unknown ${width}`)).toHaveText(`Unknown ${width}N${width}`); await expect(node(`Volt ${width}`)).toContainText(`V${width} · 400 V`); await expect(node(`Long ${width}`)).toContainText("230 V"); await expect(page.getByText("The voltage is shown where it is on record")).toBeVisible(); await noOverflow(page);
  const inside = async (t: string) => node(t).evaluate((n) => { const b = n.firstElementChild!, r = b.getBoundingClientRect(); return [...b.querySelectorAll("button")].every((x) => { const q = x.getBoundingClientRect(); return q.right <= r.right + 0.5 && q.bottom <= r.bottom + 0.5; }); }); expect(await inside(`Volt ${width}`)).toBe(true); expect(await inside(`Long ${width}`)).toBe(true);
  // The drawing fits itself again after a circuit is added, so no row is left outside it.
  await expect(async () => expect(await page.getByTestId("network").evaluate((n) => { const b = n.getBoundingClientRect(); return [...n.querySelectorAll(".react-flow__node")].every((x) => { const q = x.getBoundingClientRect(); return q.top >= b.top && q.bottom <= b.bottom && q.left >= b.left && q.right <= b.right; }); })).toBe(true)).toPass({ timeout: 10_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/voltage-${width}.png`, fullPage: true });
  await node(`Volt ${width}`).getByRole("button", { name: /Open circuit .*, 400 V/ }).click(); await expect(d.getByText("400 V", { exact: true })).toBeVisible(); await d.getByRole("button", { name: "Edit this circuit" }).click(); await d.getByLabel("Voltage").fill("690 V"); await d.getByLabel("Reason or evidence").fill("Nameplate"); await d.getByRole("button", { name: "Save changes" }).click(); await expect(d.getByText("690 V", { exact: true })).toBeVisible(); await page.keyboard.press("Escape"); await expect(node(`Volt ${width}`)).toContainText("690 V");
});
for (const width of [320, 1280]) test(`a load gets a destination location, and search finds the hopper named in it, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/BH-DP.3?tab=electrical");
  const list = page.getByTestId("outgoing"), d = page.getByRole("dialog"), name = `Bin activator BX${width}`, feeder = `BX${width}-F1`, hopper = `HX${width}`;
  await list.getByRole("button", { name: "Add circuit" }).click(); await d.getByLabel("What does it feed?").selectOption("motor"); await d.getByLabel("Feeder number").fill(feeder); await d.getByLabel("Load or panel").fill(name); await d.getByLabel("Reason or evidence").fill("Drawing"); await d.getByRole("button", { name: "Save circuit" }).click(); await expect(d).toHaveCount(0);
  await list.getByRole("button", { name: feeder, exact: true }).click(); await expect(d).toContainText("Unknown. No location is documented for this destination. Use Edit to add it.");
  await d.getByRole("button", { name: "Edit this circuit" }).click(); await d.getByLabel("Destination location").fill(`Batch house. From hopper ${hopper} (chromite). To SC4315`); await d.getByLabel("Reason or evidence").fill("Flow diagram"); await d.getByRole("button", { name: "Save changes" }).click();
  const place = d.locator("section").filter({ has: page.getByRole("heading", { name: "Destination location" }) }); await expect(place).toContainText(hopper); await expect(place).not.toContainText("Unknown"); await noOverflow(page); if (process.env.SHOT) { await place.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/place-drawer-${width}.png` }); }
  await page.keyboard.press("Escape"); await expect(list).toContainText(hopper); await page.goto(`/search?q=${hopper}`); await expect(page.getByRole("main")).toContainText(name); await expect(page.getByRole("main")).toContainText(`Destination locationBatch house. From hopper ${hopper}`); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/place-search-${width}.png` });
});
for (const width of [320, 1280]) test(`a deduster is equipment: its motor is linked to it, green in the network, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); const id = `DCX${width}`, hopper = `HY${width}`, post = (url: string, data: object, method = "post") => page.request.fetch(`/api${url}`, { method, data, headers: { "x-requested-with": "utilitytech" } });
  const made = await (await post("/equipment", { equipmentId: id, name: "Dedusting unit", description: `On hopper ${hopper} (chromite)`, category: "Machine", voltage: null, location: { code: "CT1", description: "Cullet tower 1" } })).json(), c = await (await post("/equipment/BH-DP.3/circuits", { feederReference: `${id}-M1-F1`, destinationText: `Dedusting unit fan ${id}`, fedType: "fan", reason: "Drawing" })).json();
  expect((await post(`/circuits/${c._id}`, { revision: c.revision, reason: "Drawing", destinationEquipmentId: made._id }, "patch")).status()).toBe(200);
  await page.goto("/equipment/BH-DP.3?tab=electrical"); const list = page.getByTestId("outgoing"), d = page.getByRole("dialog"); await expect(list).toContainText(`On hopper ${hopper}`); await expect(page.getByTestId("network").getByRole("button", { name: id, exact: true })).toHaveClass(/text-ok-text/); await noOverflow(page);
  await list.getByRole("button", { name: `${id}-M1-F1`, exact: true }).click(); await expect(d).toContainText("Cullet tower 1"); await expect(d).toContainText(`On hopper ${hopper}`); await noOverflow(page); if (process.env.SHOT) { await d.getByRole("heading", { name: "Destination location" }).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/deduster-drawer-${width}.png` }); }
  await page.goto(`/search?q=${hopper}`); await expect(page.getByRole("main")).toContainText(id); await page.goto(`/equipment/${id}`); await expect(page.getByRole("main")).toContainText("Dedusting unit"); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/deduster-page-${width}.png`, fullPage: true });
});
for (const width of [320, 1280]) test(`a panel is registered and linked, an end load is green, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/BH-DP.3?tab=electrical");
  const list = page.getByTestId("outgoing"), d = page.getByRole("dialog"), net = page.getByTestId("network"), panel = `NEW-DP${width}`;
  const add = async (type: string, name: string, shot?: string) => { await list.getByRole("button", { name: "Add circuit" }).click(); await d.getByLabel("What does it feed?").selectOption(type); await d.getByLabel("Load or panel").fill(name); await d.getByLabel("Reason or evidence").fill("Drawing"); if (type === "panel") await expect(d).toContainText("it is added to Equipment"); if (shot && process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${shot}-${width}.png` }); await d.getByRole("button", { name: "Save circuit" }).click(); await expect(d).toHaveCount(0); };
  await add("lighting", `Hall ${width}`); await add("panel", panel, "add-panel"); const other = `Stirrer Panel ${width}`; await list.getByRole("button", { name: "Add circuit" }).click(); await d.getByLabel("What does it feed?").selectOption("other"); await d.getByLabel("Load or panel").fill(other); await d.getByLabel("Reason or evidence").fill("Drawing"); await d.getByRole("button", { name: "Save circuit" }).click(); await expect(d).toHaveCount(0);
  await expect(list.getByRole("listitem").filter({ hasText: `Hall ${width}` })).toContainText("Lighting"); await expect(net.getByRole("button", { name: `Hall ${width}`, exact: true })).toHaveClass(/text-ok-text/); await expect(net.getByRole("button", { name: panel, exact: true })).not.toHaveClass(/text-ok-text/); await noOverflow(page);
  const row = list.getByRole("listitem").filter({ hasText: other }); await row.getByRole("button", { name: /Edit load or panel/ }).click(); await expect(d.getByLabel("What is it?")).toHaveValue("other"); await d.getByLabel("What is it?").selectOption(""); await d.getByRole("button", { name: "Save" }).click(); await expect(d).toHaveCount(0);
  await expect(net.getByRole("button", { name: other, exact: true })).not.toHaveClass(/text-ok-text/); await expect(page.getByText("Dashed boxes that are not green are panels, transformers or busbars")).toBeVisible(); await row.getByRole("button", { name: /Edit load or panel/ }).click(); await d.getByLabel("What is it?").selectOption("transformer"); await d.getByRole("button", { name: "Save" }).click(); await expect(d).toHaveCount(0); await expect(row).toContainText("Transformer"); await expect(net.getByRole("button", { name: other, exact: true })).not.toHaveClass(/text-ok-text/); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/panels-${width}.png`, fullPage: true });
  await list.getByRole("link", { name: panel, exact: true }).click(); await expect(page).toHaveURL(new RegExp(`/equipment/${panel}`)); await expect(page.getByRole("heading", { name: panel, level: 1 })).toBeVisible();
});
test("others see that a load is missing, without a button to add it", async ({ page }) => {
  await signIn(page, "engineer"); await page.goto("/circuits?flag=no_destination_recorded"); await expect(page.getByLabel("Filter circuits")).toHaveValue("noload"); await page.goto("/equipment/UT-DPG.3?tab=electrical"); await expect(page.getByTestId("outgoing")).toContainText("Pump room lighting"); await expect(page.getByRole("button", { name: /(Add|Edit) (load|circuit)/ })).toHaveCount(0);
});

test("a failed insulation test stays in sight while the details are closed", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 }); await signIn(page, "viewer");
  await page.route(/\/api\/equipment\/UT-MDP\/circuits/, async (r) => { const res = await r.fetch(), body = await res.json(); for (const c of body.items) if (c.latestTest) c.latestTest.recordedResult = "NOK"; await r.fulfill({ response: res, json: body }); });
  await page.goto("/network?root=UT-MDP"); const row = page.getByTestId("outgoing").getByRole("listitem").filter({ hasText: "03.LA001" });
  await expect(row.getByText("Last test NOK")).toBeVisible(); await expect(row).not.toContainText("MΩ"); await noOverflow(page);
});

for (const width of [320, 1280]) test(`a main transformer is drawn before its panel, not verified, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/equipment/TR-DP9.9?tab=electrical");
  const net = page.getByTestId("network"), node = (t: string) => net.locator(".react-flow__node").filter({ hasText: t }), side = width < 600 ? "y" : "x";
  await expect(node("TRF 3_2500kVA")).toContainText("Supply not verified"); await expect(net.locator(".react-flow__edge")).toHaveCount(2); await page.waitForTimeout(300);
  const at = async (t: string) => (await node(t).boundingBox())![side]; expect(await at("TRF 3_2500kVA")).toBeLessThan(await at("TR-DP9.9")); expect(await at("TR-DP9.9")).toBeLessThan(await at("Heater"));
  await expect(page.getByTestId("outgoing")).not.toContainText("TRF 3"); await expect(page.getByRole("heading", { name: "Outgoing circuits (1)" })).toBeVisible(); await noOverflow(page);
  await net.getByRole("button", { name: "Open circuit +20.BA001 from TRF 3_2500kVA AF / Transfo T7369 to TR-DP9.9" }).click(); await expect(page.getByRole("dialog").getByText("Supply not verified")).toBeVisible();
});

for (const width of [320, 1280]) test(`panels that feed each other share one line inside the map at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/network?root=SYNC-9");
  const net = page.getByTestId("network"), card = net.locator(".react-flow__node").filter({ hasText: "TR-DP9.7" }), lines = net.locator(".react-flow__edge-path");
  await expect(card).toContainText("→ +11.BA001"); await expect(card).toContainText("← 01.BA001"); await expect(lines).toHaveCount(3); await expect(net.locator(".react-flow__node").filter({ hasText: "GEN1" })).toContainText("Supply not verified"); await expect(net.locator(".react-flow__edge-path[marker-start][marker-end]")).toHaveCount(1); await page.waitForTimeout(300);
  const f = (await net.boundingBox())!; for (const l of await lines.all()) { const b = (await l.boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(f.x); expect(b.x + b.width).toBeLessThanOrEqual(f.x + f.width); }
  await net.getByRole("button", { name: "Open circuit 01.BA001 from SYNC-9 to TR-DP9.7" }).click(); await expect(page.getByRole("dialog").getByRole("heading", { name: "01.BA001" })).toBeVisible();
});

for (const width of [320, 1280]) test(`the spare transformer is marked as standby supply at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/equipment/TR-DP9.6?tab=electrical");
  const net = page.getByTestId("network"); await expect(net.locator(".react-flow__node").filter({ hasText: "TR-DPS" })).toContainText("Standby supply");
  await expect(net.locator(".react-flow__edge-path")).toHaveAttribute("style", /dasharray/);
  await expect(page.getByRole("listitem").filter({ hasText: "Standby supply" })).toHaveCount(2); await expect(page.getByRole("heading", { name: "Outgoing circuits (0)" })).toBeVisible();
});

test("Verify sits beside Not yet verified, asks for evidence and is for administrators only", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 }); await signIn(page, "administrator"); await page.goto("/equipment/TR-DP1.1?tab=electrical");
  const box = page.getByRole("dialog"), confirm = async (reason: string) => { await expect(box.last().getByRole("button", { name: "Mark verified" })).toBeDisabled(); await box.last().getByLabel("Reason or evidence").last().fill(reason); await box.last().getByRole("button", { name: "Mark verified" }).click(); };
  await page.getByRole("button", { name: "Verify this equipment" }).click(); await noOverflow(page); await box.getByRole("button", { name: "Cancel" }).click(); await expect(box).toHaveCount(0); await expect(page.getByText("Not yet verified")).toBeVisible();
  await page.getByRole("button", { name: "Verify this equipment" }).click(); await confirm("Nameplate"); await expect(box).toHaveCount(0); await expect(page.getByText("Verified", { exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: /^Verify/ })).toHaveCount(0);
  await page.goto("/equipment/TR-DP1.1"); await page.getByRole("button", { name: "Verify location" }).click(); await expect(box).toContainText("UTB-Y1-5.5-LVR"); await confirm("Site visit"); await expect(page.getByText("Nobody has confirmed it on site yet")).toHaveCount(0); await expect(page.getByText("UTB-Y1-5.5-LVR").first()).toBeVisible();
  await page.goto("/equipment/SYNC-9?tab=electrical"); await page.getByRole("button", { name: "02.BA001", exact: true }).click(); await box.getByRole("button", { name: "Verify this circuit" }).click(); await confirm("Label on panel"); await expect(box).toHaveCount(1); await expect(box.getByText("Verified", { exact: true })).toBeVisible();
  for (const role of ["engineer", "viewer"]) { await page.context().clearCookies(); await signIn(page, role); await page.goto("/equipment/UT-DPG.3"); await expect(page.getByText("Not yet verified").first()).toBeVisible(); await expect(page.getByRole("button", { name: /^Verify/ })).toHaveCount(0); }
});

for (const width of [320, 1600]) for (const role of ["administrator", "viewer"]) test(`the arrows of the 3D model form a cross in the middle for ${role} at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await signIn(page, role); await page.goto("/locations?building=UTB"); await expect(page.getByTestId("site-model")).toHaveAttribute("data-ready", "true");
  const group = page.getByRole("group", { name: "Move the model" }), at = async (name: string) => { const b = (await group.getByRole("button", { name }).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, h: b.height, w: b.width }; }, all = (await group.boundingBox())!;
  const [up, down, left, right, mid, inn, out, l, r] = [await at("Move up"), await at("Move down"), await at("Move left"), await at("Move right"), await at("Whole view"), await at("Zoom in"), await at("Zoom out"), await at("Turn left"), await at("Turn right")], same = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1.5);
  same(mid.x, all.x + all.width / 2); same(up.x, mid.x); same(down.x, mid.x); same(left.y, mid.y); same(right.y, mid.y); same(mid.x - left.x, right.x - mid.x); same(mid.y - up.y, down.y - mid.y);
  same(inn.x, out.x); expect(inn.y).toBeLessThan(out.y); same(l.x, r.x); expect(l.y).toBeLessThan(r.y); same(mid.x - l.x, inn.x - mid.x); for (const b of [up, down, left, right, mid, inn, out, l, r]) { expect(b.h).toBeGreaterThanOrEqual(44); expect(b.w).toBeGreaterThanOrEqual(44); }
  await noOverflow(page); if (process.env.SHOT) { await group.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/pad-${role}-${width}.png` }); }
});

for (const width of [320, 1280]) test(`the roof is a level in the table and in the 3D model at ${width} px`, async ({ page }) => {
  // Added to the answer only, so the other tests keep their data.
  await page.route("**/api/locations/map", async (route) => { const r = await route.fetch(), map = await r.json(), one = map.items.find((i: any) => i.building === "UTB"); map.items = map.items.filter((i: any) => !i.roof); map.items.push(...["ROOF-DP1", "ROOF-DP2"].map((id) => ({ ...one, _id: id, equipmentId: id, zone: "Y2", levelM: null, roof: true, verified: true, wall: null, position: null, roomId: null, place: "Roof of utility building" }))); await route.fulfill({ response: r, json: map }); });
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/locations?building=UTB");
  const model = page.getByTestId("site-model"), shot = (n: string) => process.env.SHOT ? model.screenshot({ path: `${process.env.SHOT}/${n}-${width}.png` }) : null; await expect(model).toHaveAttribute("data-ready", "true"); await page.waitForTimeout(700); await shot("roof-all");
  await page.getByRole("button", { name: "Y2, roof: 2 items, 2 confirmed on site" }).click(); await expect(page).toHaveURL(/level=roof/); await expect(page.getByRole("heading", { name: "Zone Y2, roof" })).toBeVisible();
  await expect(model.getByRole("link", { name: /ROOF-DP1/ })).toBeVisible(); await noOverflow(page); await page.waitForTimeout(700); await shot("roof");
  await page.goto("/locations?building=UTB"); await expect(model).toHaveAttribute("data-ready", "true"); await choose(page, "Levels", "Roof"); await expect(model.locator("a")).toHaveCount(2);
});

for (const width of [320, 1280]) test(`locations lead from building to square to panel at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/locations");
  await page.getByRole("button", { name: /^Y1, level \+5\.5 m: 2 items/ }).click(); await expect(page.getByRole("heading", { name: "Low voltage room" })).toBeVisible(); await noOverflow(page);
  await page.getByRole("listitem").getByRole("link", { name: /^UT-MDP/ }).click(); await expect(page).toHaveURL(/equipment\/UT-MDP/); await page.getByRole("link", { name: "UTB-Y1-5.5-LVR" }).first().click(); await expect(page.getByRole("heading", { name: "Zone Y1, level +5.5 m" })).toBeVisible();
  await building(page, "Furnace building 20"); await expect(page.getByText("No equipment is recorded in this building yet.")).toBeVisible();
});

for (const width of [320, 1280]) test(`a registered transformer leads to its panel and back at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "viewer"); await page.goto("/network?root=TR-DP9.5");
  const net = page.getByTestId("network"), node = (t: string) => net.locator(".react-flow__node").filter({ hasText: t }), side = width < 600 ? "y" : "x";
  await expect(net.locator(".react-flow__edge")).toHaveCount(2); await expect(net).not.toContainText("Supply not verified"); await expect(page.getByText(/linked to their panels by the register/)).toBeVisible(); await page.waitForTimeout(300);
  expect((await node("TR 9.5").boundingBox())![side]).toBeLessThan((await node("TR-DP9.5").boundingBox())![side]); await noOverflow(page);
  await net.getByRole("button", { name: "Open circuit +20.BA001 from TR 9.5 to TR-DP9.5" }).click(); const d = page.getByRole("dialog"); await expect(d.getByText("Documented, not verified")).toBeVisible(); await expect(d.getByText(/same serial number for TR 9.5/)).toBeVisible(); await d.getByRole("button", { name: "Close" }).click();
  await node("TR 9.5").getByText("TR 9.5", { exact: true }).click(); await expect(page).toHaveURL(/root=TR(\+|%20)9\.5/); await expect(page.getByRole("heading", { name: "Outgoing circuits (1)" })).toBeVisible(); await expect(page.getByTestId("outgoing")).toContainText("TR-DP9.5");
});

for (const width of [320, 1280]) test(`the 3D model leads from the dashboard to a floor at ${width} px`, async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width, height: 900 }); await signIn(page, "viewer"); await page.goto("/");
  const model = page.getByTestId("site-model"), canvas = model.locator("canvas"); await expect(model).toHaveAttribute("data-ready", "true"); await expect(page.getByText(/^Schematic\. The buildings and roads follow the site plan of 12\/03\/2025/)).toBeVisible(); await noOverflow(page);
  for (const b of await model.locator("button").all()) await expect(b).toBeVisible();
  await model.getByRole("button", { name: "3D model: Utility building" }).click(); await expect(page).toHaveURL(/locations\?building=UTB/); await expect(model).toHaveAttribute("data-ready", "true"); await expect(canvas).toHaveCount(1);
  await page.waitForTimeout(700); const before = await canvas.screenshot(); await page.getByRole("button", { name: "Turn left" }).click(); await page.waitForTimeout(200); expect((await canvas.screenshot()).equals(before)).toBe(false); await page.getByRole("button", { name: "Whole view" }).click(); await page.waitForTimeout(700);
  // Looks for a floor with equipment the way a person does: by selecting spots in the picture.
  const box = (await canvas.boundingBox())!;
  search: for (let y = 0.25; y < 0.8; y += 0.05) for (let x = 0.15; x < 0.9; x += 0.08) { await canvas.click({ position: { x: box.width * x, y: box.height * y }, force: true }); if (/level=/.test(page.url())) break search; }
  await expect(page).toHaveURL(/building=UTB&zone=Y\d&level=/); await expect(page.getByRole("heading", { name: /^Zone Y\d, level/ })).toBeVisible(); await noOverflow(page); expect(errors).toEqual([]);
});

for (const width of [320, 1280]) test(`the second bridge leads to the corridor beside the mould workshop at ${width} px`, async ({ page }) => {
  await page.route("**/api/locations/map", async (route) => {
    const r = await route.fetch(), m = await r.json(); let n = 0; const id = () => (++n).toString(16).padStart(24, "c");
    const room = (_id: string, name: string, building: string, zone: string, levelM: number, wall: string) => ({ _id, name, building, buildingName: building, zone, levelM, wall, revision: 0 }), on = (equipmentId: string, building: string, zone: string, levelM: number, wall: string | null, position: number | null, roomId: string | null = null) => ({ ...m.items[0], _id: id(), equipmentId, description: null, building, zone, levelM, room: null, roomId, place: null, wall, position, verified: true });
    m.rooms = [room("ws", "Maintenance workshop", "UTB", "Y3", 9, "left"), room("me", "Maintenance workshop corridor", "UTB", "Y3", 9, "corridor_center"), room("mw", "Mould workshop", "UTB", "Y2", 9, "left"), room("cr", "Batch & Furnace Control Room", "UTB", "Y1", 9, "left"), room("fl", "Fan Panel Room Left", "F10", "A1", 0, "right"), room("fr", "Fan Panel Room Right", "F10", "A1", 0, "right"), room("bf", "Panel room behind the furnace", "F10", "A1", 0, "behind"), room("fp", "Fan Panel Room Furnace (FPF)", "F10", "A1", 9, "left")];
    m.items = [...m.items.filter((i: any) => !(i.building === "UTB" && i.levelM === 9) && !(i.building === "F10" && i.zone === "A1")), on("MOW-UP1", "UTB", "Y2", 9, "right", 1, "mw"), on("MOW-DP1", "UTB", "Y2", 9, "right", 2, "mw"), ...["UBU-BMS-RIO3", "UT-MCC.4", "UT-DP2.1", "UBU-FCU-RIO3"].map((e, i) => on(e, "UTB", "Y2", 9, "corridor_right", i + 1)), on("JP-UP1", "UTB", "Y2", 9, "right", 1), on("JP-DP1", "UTB", "Y2", 9, "right", 2), on("ME-UP1", "UTB", "Y3", 9, "right", 1, "me"), on("ME-DP1", "UTB", "Y3", 9, "right", 2, "me"), on("F1-OC-UDP", "UTB", "Y1", 9, "right", null, "cr"),
      on("LAHTI_MCC.06", "F10", "A1", 0, "back", 1), on("LAHTI_MCC.07", "F10", "A1", 0, "back", 2), on("F1-MCC.1", "F10", "A1", 0, "front", null, "bf"), on("F1-MDP-7", "F10", "A1", 0, null, null, "bf"), on("F1-MDP-3", "F10", "A1", 0, null, null, "fl"), on("F1-MDP-1", "F10", "A1", 0, null, null, "fr"), on("F1-MDP-5", "F10", "A1", 9, "back", 1, "fp"), on("F2-TP1", "BRG", "B1", 9, "right", null), ...["IS-1", "IS-2", "IS-3"].map((e) => on(e, "F10", "A2-1", 9, null, null)), on("COLD-1", "F10", "A2-2", 9, null, null), on("PWA", "F10", "A2", 5.5, null, null)];
    await route.fulfill({ response: r, json: m });
  });
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "viewer"); const model = page.getByTestId("site-model"), shot = async (name: string) => { if (process.env.SHOT) { await page.waitForTimeout(900); await model.screenshot({ path: `${process.env.SHOT}/second-${name}-${width}.png` }); } };
  await page.goto("/locations?building=UTB&zone=Y2&level=9"); await expect(model).toHaveAttribute("data-ready", "true"); for (const name of ["MOW-UP1", "MOW-DP1", "UT-MCC.4", "UT-DP2.1", "JP-DP1"]) await expect(model.locator("a", { hasText: name })).toHaveCount(1); await expect(page.getByText(/the IS machines between that bridge and the third, and that the second bridge leads into the corridor of Y2/)).toBeVisible(); await noOverflow(page); await shot("y2");
  await page.goto("/locations?building=UTB&zone=Y3&level=9"); await expect(model).toHaveAttribute("data-ready", "true"); for (const name of ["ME-UP1", "ME-DP1"]) await expect(model.locator("a", { hasText: name })).toHaveCount(1); await noOverflow(page); await shot("y3");
  await page.goto("/locations?building=F10&zone=A1&level=0"); await expect(model).toHaveAttribute("data-ready", "true"); for (const name of ["LAHTI_MCC.06", "LAHTI_MCC.07"]) await expect(model.locator("a", { hasText: name })).toHaveCount(1); await noOverflow(page); await shot("a1");
  if (process.env.SHOT) { await page.goto("/"); await expect(model).toHaveAttribute("data-ready", "true"); await choose(page, "Buildings", "Utility building", "Furnace building 10", "Bridges between F10 and Utility"); await shot("all"); await choose(page, "Levels", "+9.0 m"); await shot("nine"); await page.goto("/locations?building=F10"); await expect(model).toHaveAttribute("data-ready", "true"); await shot("f10"); }
});

for (const width of [320, 1280]) test(`the MCC room of the Batch house fills its right wall at ${width} px`, async ({ page }) => {
  await page.route("**/api/locations/map", async (route) => {
    const r = await route.fetch(), m = await r.json(); let n = 0; const room = (_id: string, name: string, wall: string) => ({ _id, name, building: "BAH", buildingName: "Batch house", zone: null, levelM: 12, wall, revision: 0 }), on = (equipmentId: string, wall: string, position: number | null, roomId: string | null) => ({ ...m.items[0], _id: (++n).toString(16).padStart(24, "d"), equipmentId, description: null, building: "BAH", zone: null, levelM: 12, room: null, roomId, place: null, wall, position, verified: true });
    m.rooms = [room("cpc", "Control Panel Corner", "front"), room("mcc", "MCC room", "right")]; const b = m.buildings.find((e: any) => e.code === "BAH"); if (b) b.levels = [...new Set([...b.levels, 12])].sort((x: any, y: any) => y - x); else m.buildings.push({ code: "BAH", name: "Batch house", zones: [], levels: [12] });
    m.items = [...m.items.filter((i: any) => i.building !== "BAH" || i.levelM !== 12), on("LAHTI_MCC.03", "left", 1, "mcc"), on("LAHTI_MCC.02", "left", 2, "mcc"), on("LAHTI_MCC.05", "right", 1, "mcc"), on("LAHTI_MCC.04", "right", 2, "mcc"), on("LAHTI_MCC.01", "right", 3, "mcc"), ...["BH-UDP", "BH-UP1", "LCC1", "UT-UP3.2"].map((e) => on(e, "front", null, "cpc")), on("BH-DP.3", "front", null, null)]; await route.fulfill({ response: r, json: m });
  });
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "viewer"); await page.goto("/locations?building=BAH&zone=none&level=12"); const model = page.getByTestId("site-model"); await expect(model).toHaveAttribute("data-ready", "true"); await expect(model.locator("a", { hasText: "LAHTI_MCC.01" })).toHaveCount(1); await noOverflow(page);
  if (process.env.SHOT) { await page.waitForTimeout(900); await model.screenshot({ path: `${process.env.SHOT}/mcc-room-${width}.png` }); }
});

for (const width of [320, 1280]) test(`a panel in the first bridge is on the map and in 3D at ${width} px`, async ({ page }) => {
  await page.route("**/api/locations/map", async (route) => { const r = await route.fetch(), m = await r.json(); m.items.push({ ...m.items[0], _id: "b".repeat(24), equipmentId: "F2-TP1", description: null, building: "BRG", zone: "B1", levelM: 9, room: null, roomId: null, place: "First bridge between F10 and Utility", wall: "right", position: null, verified: true }); await route.fulfill({ response: r, json: m }); });
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "viewer"); await page.goto("/locations?building=all"); const model = page.getByTestId("site-model"); await expect(model).toHaveAttribute("data-ready", "true"); await page.waitForTimeout(700); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/bridge-all-${width}.png` });
  await page.getByRole("table").getByRole("button", { name: "Bridges between F10 and Utility" }).click(); await expect(page).toHaveURL(/building=BRG/); await expect(page.getByRole("columnheader", { name: "B1 First bridge" })).toBeVisible();
  await page.getByRole("button", { name: "B1, level +9.0 m: 1 item, 1 confirmed on site" }).click(); await expect(page.getByRole("heading", { name: "Zone B1, First bridge, level +9.0 m" })).toBeVisible(); await expect(page.getByRole("listitem").getByRole("link", { name: /^F2-TP1/ })).toContainText("Right wall"); await expect(model.locator("a")).toHaveText(["F2-TP1"]); await noOverflow(page);
  if (process.env.SHOT) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOT}/bridge-one-${width}.png` });
    await page.goto("/"); await expect(model).toHaveAttribute("data-ready", "true"); await choose(page, "Buildings", "Utility building", "Furnace building 10", "Bridges between F10 and Utility"); await page.waitForTimeout(900); await model.screenshot({ path: `${process.env.SHOT}/bridge-near-${width}.png` }); }
});

/** Ticks entries in a dropdown list of the 3D model, then closes it. */
/** Chooses in the list of buildings, which then closes. */
async function building(page: Page, name: string) { await page.getByRole("button", { name: /^Building: / }).click(); await page.getByRole("menuitemradio", { name }).click(); await expect(page.getByRole("menu")).toHaveCount(0); await expect(page.getByRole("button", { name: `Building: ${name}` })).toBeVisible(); }
async function choose(page: Page, list: "Buildings" | "Levels", ...entries: string[]) {
  await page.getByRole("button", { name: new RegExp(`^${list}: `) }).click(); const menu = page.getByRole("menu");
  for (const name of entries) await menu.getByRole("menuitemcheckbox", { name, exact: true }).click();
  await page.keyboard.press("Escape"); await expect(menu).toHaveCount(0);
}
for (const width of [320, 1280]) test(`the level list shows one floor with its panels at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await signIn(page, "viewer"); await page.goto("/");
  const model = page.getByTestId("site-model"), list = page.getByRole("button", { name: /^Levels: / }); await expect(model).toHaveAttribute("data-ready", "true"); await expect(list).toHaveText("All levels"); await expect(model.getByRole("link")).toHaveCount(0);
  const frame = (await model.boundingBox())!, corner = (await list.boundingBox())!; expect(corner.y + corner.height).toBeLessThanOrEqual(frame.y); if (width === 1280) expect(Math.abs(frame.x + frame.width - corner.x - corner.width)).toBeLessThan(2);
  await list.click(); await expect(page.getByRole("menuitemcheckbox")).toHaveText(["All levels", "-3.7 m", "0.0 m", "+5.5 m", "+9.0 m"]); await expect(page.getByRole("menuitemcheckbox", { name: "All levels" })).toBeChecked(); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/list-${width}.png` }); await page.keyboard.press("Escape");
  await choose(page, "Levels", "+5.5 m"); await expect(list).toHaveText("+5.5 m"); await expect(model.locator("a")).toHaveText(["TR-DP1.1", "UT-MDP"]); await noOverflow(page);
  await choose(page, "Levels", "0.0 m"); await expect(list).toHaveText("2 levels"); await expect(model.locator("a")).toHaveCount(3); await choose(page, "Levels", "+5.5 m"); await expect(model.locator("a")).toHaveText(["UT-DPG.3"]);
  await page.waitForTimeout(600); const before = await model.locator("canvas").screenshot(); await page.getByRole("button", { name: "Zoom in" }).click(); await page.waitForTimeout(200); expect((await model.locator("canvas").screenshot()).equals(before)).toBe(false);
  await model.getByRole("link", { name: "UT-DPG.3" }).click(); await expect(page).toHaveURL(/equipment\/UT-DPG\.3/);
});

for (const width of [320, 1280]) test(`the 3D model shows chosen buildings and can be moved at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1100 }); await signIn(page, "viewer"); await page.goto("/");
  const model = page.getByTestId("site-model"), canvas = model.locator("canvas"), names = model.locator("button"); await expect(model).toHaveAttribute("data-ready", "true");
  const all = await names.count(); expect(all).toBeGreaterThanOrEqual(3);
  await choose(page, "Buildings", "Utility building"); await expect(names).toHaveText([width < 640 ? "UT" : "Utility building"], { useInnerText: true }); const legend = page.locator("dl[aria-label='Short names']"); await expect(legend).toContainText("CT1Cullet tower 1"); await expect(legend).toBeVisible({ visible: width < 640 }); await choose(page, "Buildings", "Furnace building 10"); await expect(names).toHaveCount(2); await noOverflow(page);
  await choose(page, "Levels", "+5.5 m"); await expect(model.locator("a")).toHaveText(["TR-DP1.1", "UT-MDP"]); await choose(page, "Buildings", "Utility building"); await expect(model.locator("a")).toHaveCount(0);
  await choose(page, "Buildings", "All buildings"); await expect(names).toHaveCount(all); await choose(page, "Levels", "All levels"); await choose(page, "Buildings", "Utility building"); await page.waitForTimeout(700);
  // The name of the building travels with the picture. Measured within the picture, because the page scrolls to the buttons.
  const at = async () => { await page.waitForTimeout(250); const b = (await names.first().boundingBox())!, m = (await model.boundingBox())!; return { x: b.x - m.x, y: b.y - m.y }; }, start = await at(); await page.getByRole("button", { name: "Move right" }).click(); const right = await at(); expect(right.x).toBeGreaterThan(start.x + 5);
  await page.getByRole("button", { name: "Move down" }).click(); expect((await at()).y).toBeGreaterThan(right.y + 5); await page.getByRole("button", { name: "Move up" }).click(); await page.getByRole("button", { name: "Move left" }).click(); expect(Math.abs((await at()).x - start.x)).toBeLessThan(2);
  await page.getByRole("button", { name: "Drag turns" }).click(); await canvas.scrollIntoViewIfNeeded(); const from = await at(), box = (await canvas.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height * 0.8;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 30, y - 25, { steps: 5 }); await page.mouse.up(); const to = await at(); expect(to.x - from.x).toBeGreaterThan(10); expect(from.y - to.y).toBeGreaterThan(8); await expect(page).toHaveURL(/\/$/);
});

test("an administrator places panels on walls and sets the compass; everyone chooses how to read it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 }); await signIn(page, "administrator"); await page.goto("/locations?building=UTB&zone=Y1&level=5.5");
  const place = page.getByRole("group", { name: "Place on a wall" }), row = (id: string) => page.getByRole("listitem").filter({ hasText: id }), directions = page.getByRole("group", { name: "Directions" });
  await expect(place).toContainText("left is the Batch house side"); await expect(place.getByRole("button", { name: "Left", exact: true })).toBeDisabled(); await expect(directions.getByRole("button", { name: "Compass" })).toBeEnabled();
  await page.getByLabel("Tick TR-DP1.1").check(); await page.getByLabel("Tick UT-MDP").check(); await expect(place).toContainText("2 ticked"); await expect(place.getByRole("button", { name: "Left", exact: true })).toBeDisabled();
  await place.getByLabel("Reason or evidence").fill("Seen on site"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/place.png`, fullPage: true }); await place.getByRole("button", { name: "Left", exact: true }).click();
  await expect(row("UT-MDP")).toContainText("Left wall"); await expect(row("TR-DP1.1")).toContainText("Left wall"); await expect(page.getByText("placed on a wall")).toContainText("2 placed on a wall or in the corridor"); await expect(place).toContainText("Saved.");
  await page.getByText("Compass: 90° at the round-about").click(); await page.getByLabel("Compass reading (degrees)").fill("270"); await expect(page.getByText("Front faces east, Back faces west, Left faces south, Right faces north.")).toBeVisible();
  const form = page.locator("form").filter({ has: page.getByLabel("Compass reading (degrees)") }); await form.getByLabel("Reason or evidence").fill("Phone compass"); await form.getByRole("button", { name: "Save compass" }).click(); await expect(page.getByText("Compass: 270° at the round-about")).toBeVisible();
  await directions.getByRole("button", { name: "Compass" }).click(); await expect(row("UT-MDP")).toContainText("South (left) wall"); await page.getByRole("group", { name: "See from" }).getByRole("button", { name: "East (front)" }).click();
  await page.reload(); await expect(row("UT-MDP")).toContainText("South (left) wall"); await page.goto("/equipment/UT-MDP"); await expect(page.getByRole("main")).toContainText("South (left)");
  await page.context().clearCookies(); await page.setViewportSize({ width: 320, height: 800 }); await signIn(page, "viewer"); await page.goto("/locations?building=UTB&zone=Y1&level=5.5"); await expect(row("UT-MDP")).toContainText("South (left) wall"); await expect(page.getByRole("checkbox")).toHaveCount(0); await expect(page.getByText("Compass: 270°")).toHaveCount(0); await noOverflow(page);
  await directions.getByRole("button", { name: "Walls" }).click(); await expect(row("UT-MDP")).toContainText("Left wall"); await expect(page.getByTestId("site-model").locator("svg")).toContainText("FLBR");
});

for (const width of [320, 1280]) test(`the 3D model zooms to the chosen square at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "viewer"); await page.goto("/locations?building=UTB"); const model = page.getByTestId("site-model"), names = model.locator("a"); await expect(model).toHaveAttribute("data-ready", "true"); await expect(names).toHaveCount(0);
  const middle = async (id: string) => { await page.waitForTimeout(700); const a = (await model.boundingBox())!, b = (await model.getByRole("link", { name: id }).boundingBox())!; expect(Math.abs(b.x + b.width / 2 - a.x - a.width / 2)).toBeLessThan(a.width * 0.35); };
  await page.getByRole("button", { name: /^Y1, level \+5\.5 m/ }).click(); await expect(names).toHaveText(["TR-DP1.1", "UT-MDP"]); await middle("UT-MDP"); await page.getByRole("button", { name: "Zoom in" }).click(); await page.getByRole("button", { name: "Zoom in" }).click(); await middle("UT-MDP");
  await page.getByRole("button", { name: /^Y3, level 0\.0 m/ }).click(); await expect(names).toHaveText(["UT-DPG.3"]); await middle("UT-DPG.3"); await expect(names).toBeVisible(); await page.getByRole("group", { name: "See from" }).getByRole("button", { name: "Front" }).click(); await middle("UT-DPG.3"); await expect(names).toBeVisible();
  await page.getByRole("button", { name: "Whole view" }).click(); await page.waitForTimeout(700); await expect(model.getByText("Y1", { exact: true })).toBeVisible(); await noOverflow(page);
});

for (const width of [320, 1280]) test(`the numbers of the ground floor plan are explained at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "viewer"); await page.goto("/locations?building=F10"); const model = page.getByTestId("site-model"), list = page.getByText("Numbers on the ground floor plan (14)"); await expect(model).toHaveAttribute("data-ready", "true");
  await expect(model.locator("[title='Entrance employees']")).toBeVisible(); await list.click(); await expect(page.getByRole("listitem").filter({ hasText: "Canteen" }).first()).toBeVisible(); await noOverflow(page);
  await page.goto("/locations?building=UTB"); await expect(page.getByText("Numbers on the ground floor plan (2)")).toBeVisible(); await page.goto("/"); await expect(model).toHaveAttribute("data-ready", "true"); await expect(page.getByText(/^Numbers on the ground/)).toHaveCount(0);
});

test("ratings from the function text fill empty fields", async ({ page }) => {
  await signIn(page, "viewer"); await page.goto("/equipment/TR%209.5"); const fact = (name: string) => page.getByRole("main").locator("dl > div").filter({ has: page.locator("dt", { hasText: name }) });
  await expect(fact("Voltage")).toContainText("26/0.4 kV"); await expect(fact("Power stated in the register")).toContainText("2500 kVA");
});

for (const width of [320, 1280]) test(`add, duplicate and rename equipment at ${width} px`, async ({ page }) => {
  const box = page.getByRole("dialog"), id = `F10-T${width}`; await page.setViewportSize({ width, height: 900 }); await signIn(page, "administrator");
  await page.goto("/locations?building=F10"); await page.goto("/equipment"); await page.getByRole("button", { name: "New equipment" }).click(); await box.getByLabel("Identifier").fill(id); await box.getByLabel("Location code").fill("F10-A3-9.0"); await box.getByLabel("Place in words").fill(`Level 9.0 | Near lift L${width}`); await box.getByLabel("Wall").selectOption("left"); await noOverflow(page); await box.getByRole("button", { name: "Add equipment" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(id); await expect(page.getByRole("main")).toContainText(`Near lift L${width}`);
  await page.getByRole("button", { name: "Duplicate" }).click(); await expect(box.getByRole("button", { name: "Add equipment" })).toBeDisabled(); await expect(box).toContainText("Give the copy its own identifier"); await expect(box.getByLabel("Location code")).toHaveValue("F10-A3-9.0"); await box.getByLabel("Identifier").fill(`${id}-B`); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/dup-${width}.png` }); await box.getByRole("button", { name: "Add equipment" }).click(); await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${id}-B`);
  await page.goto("/locations?building=F10&zone=A3&level=9"); const model = page.getByTestId("site-model"); await expect(model).toHaveAttribute("data-ready", "true"); await page.getByRole("button", { name: "Edit", exact: true }).click(); await page.waitForTimeout(700);
  const name = model.getByRole("button", { name: `Edit ${id}-B`, exact: true }); for (let i = 0; i < 4 && !await name.isVisible(); i++) { await page.getByRole("button", { name: "Zoom in" }).click(); await page.waitForTimeout(200); } await name.click();
  await box.getByLabel("Identifier").fill(`${id}-C`); await expect(box).toContainText("stays as an alias"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/rename-${width}.png` }); await box.getByLabel("Reason or evidence").fill("New label"); await box.getByRole("button", { name: "Save changes" }).click(); await expect(box).toHaveCount(0); await expect(model.getByRole("button", { name: `Edit ${id}-C`, exact: true })).toHaveCount(1); await noOverflow(page);
  await page.goto(`/search?q=${encodeURIComponent(`lift L${width}`)}`); const room = page.getByRole("link", { name: new RegExp(`Near lift L${width}.*2 items`) }); await expect(room).toBeVisible(); await noOverflow(page); await room.click(); await expect(page.getByRole("heading", { name: "Zone A3, level +9.0 m" })).toBeVisible();
  await page.goto(`/equipment/${id}-B`); await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${id}-C`); await page.context().clearCookies(); await signIn(page, "viewer"); await page.goto("/equipment"); await expect(page.getByText(/items$/)).toBeVisible(); await expect(page.getByRole("button", { name: "New equipment" })).toHaveCount(0); await page.goto(`/equipment/${id}`); await expect(page.getByRole("heading", { level: 1 })).toHaveText(id); await expect(page.getByRole("button", { name: "Duplicate" })).toHaveCount(0);
});

for (const width of [320, 1280]) test(`the dashboard has the search and the model, without quick buttons at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await signIn(page, "engineer"); await expect(page.getByTestId("site-model")).toHaveAttribute("data-ready", "true"); await expect(page.getByRole("searchbox", { name: "Search all records" })).toBeVisible();
  for (const name of ["Find equipment", "Explore network", "Start fault investigation", "View documents"]) await expect(page.getByRole("link", { name })).toHaveCount(0);
  // The lists stand beside the heading, or under it on a phone, and never on the picture.
  const box = async (l: ReturnType<Page["getByRole"]>) => (await l.boundingBox())!, picture = await box(page.getByTestId("site-model")), title = await box(page.getByRole("heading", { name: "Site in 3D" }));
  for (const name of ["Buildings: All buildings", "Levels: All levels"]) { const b = await box(page.getByRole("button", { name })); expect(b.y + b.height).toBeLessThanOrEqual(picture.y); if (width === 1280) { expect(b.x).toBeGreaterThan(title.x + title.width); expect(Math.abs(b.y + b.height / 2 - title.y - title.height / 2)).toBeLessThan(2); } }
  await expect(page.getByText("End loads, such as lighting and fans, are not counted.")).toBeVisible(); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/dash-${width}.png`, fullPage: true });
  if (width === 320) await page.getByRole("button", { name: "Menu" }).click(); for (const name of ["Equipment", "Network", "Faults", "Documents"]) await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true })).toBeVisible();
});

test("a browser without 3D can still choose a building", async ({ page }) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; }); await page.setViewportSize({ width: 320, height: 800 }); await signIn(page, "viewer"); await page.goto("/locations?building=UTB");
  await expect(page.getByText("This browser cannot show the 3D model.")).toBeVisible(); await building(page, "Furnace building 20"); await expect(page).toHaveURL(/building=F20/); await expect(page.getByRole("heading", { level: 2, name: "Furnace building 20" })).toBeVisible(); await noOverflow(page);
});

for (const width of [320, 1280]) test(`all places shows the whole site at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await signIn(page, "viewer"); await page.goto("/locations?building=UTB"); const list = page.getByRole("button", { name: /^Building: / }), model = page.getByTestId("site-model"); await expect(model).toHaveAttribute("data-ready", "true");
  await expect(list).toHaveAccessibleName("Building: Utility building"); await list.click(); await expect(page.getByRole("menuitemradio", { name: "Other places" })).toHaveCount(0); await expect(page.getByRole("menuitemradio", { name: "Utility building" })).toBeChecked(); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/building-${width}.png` }); await page.keyboard.press("Escape"); await building(page, "All places"); await expect(page).toHaveURL(/building=all/);
  // The total is the sum of the rows and the number in the list, and the model shows more than one building.
  const table = page.getByRole("table", { name: "Number of items per building" }), numbers = (await table.locator("tbody td:nth-of-type(1)").allInnerTexts()).map(Number), total = numbers.reduce((a, b) => a + b, 0); expect(numbers.length).toBeGreaterThan(1); await expect(table.locator("tfoot td").first()).toHaveText(String(total)); await list.click(); await expect(page.getByRole("menuitemradio", { name: "All places" })).toHaveText(`All places${total}`); await page.keyboard.press("Escape");
  await expect(model.getByRole("button", { name: "3D model: Utility building" })).toBeAttached(); await expect(list).toHaveCount(1); await noOverflow(page);
  await table.getByRole("button", { name: "Utility building" }).click(); await expect(page).toHaveURL(/building=UTB/); await expect(page.getByRole("heading", { level: 2, name: "Utility building" })).toBeVisible();
  // Old links to places without a building still lead somewhere useful.
  await page.goto("/locations?building=none&zone=none&level=none"); await expect(page.getByRole("heading", { level: 2, name: "All places" })).toBeVisible();
});

for (const width of [700, 1280, 1920]) test(`every page uses the full width at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await signIn(page, "administrator"); const model = page.getByTestId("site-model"), menu = width >= 1024 ? 240 : 0;
  await page.goto("/"); await expect(model).toHaveAttribute("data-ready", "true"); const box = (await model.boundingBox())!;
  for (const gap of [box.x - menu, width - box.x - box.width]) { expect(gap).toBeGreaterThan(20); expect(gap).toBeLessThan(65); }
  for (const url of ["/", "/equipment", "/equipment/UT-DPG.3", "/locations?building=UTB", "/rooms", "/network", "/faults", "/documents", "/circuits", "/imports", "/admin"]) {
    await page.goto(url); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); const cards = page.locator("main section.bg-card"); await expect(cards.first()).toBeVisible();
    await expect.poll(async () => cards.evaluateAll((l) => { const r = l.map((e) => e.getBoundingClientRect()).filter((b) => b.width); return [Math.min(...r.map((b) => b.left)), innerWidth - Math.max(...r.map((b) => b.right))].map(Math.round); }), { message: url }).toEqual([menu + 24, 24]); await noOverflow(page);
  }
  // On Locations the building stands beside the model, and under it on a small screen.
  await page.goto("/locations?building=UTB"); const card = async (name: string) => (await page.locator("main section", { has: page.getByRole("heading", { level: 2, name, exact: true }) }).boundingBox())!; await expect(model).toHaveAttribute("data-ready", "true");
  const left = await card("3D model"), right = await card("Utility building"); if (width >= 1100) { expect(right.y).toBe(left.y); expect(right.x).toBeGreaterThan(left.x + left.width); } else expect(right.y).toBeGreaterThan(left.y + left.height);
  // The chosen square opens straight under the building, in the same column.
  await page.goto("/locations?building=UTB&zone=Y1&level=5.5"); await expect(model).toHaveAttribute("data-ready", "true");
  // The page can still scroll to the square between two readings, so they are taken again until they belong together.
  await expect.poll(async () => { const square = await card("Zone Y1, level +5.5 m"), above = await card("Utility building"); return [square.x - above.x, square.y - above.y - above.height].map(Math.round); }).toEqual([0, 16]); await noOverflow(page);
});

for (const width of [320, 1280]) test(`make a room, put panels in it by number, and see it in 3D at ${width} px`, async ({ page }) => {
  const box = page.getByRole("dialog"), model = page.getByTestId("site-model"), n = String(width), name = `Pump room ${n}`, level = width === 320 ? "9" : "5.5", levelName = width === 320 ? "+9.0 m" : "+5.5 m"; await page.setViewportSize({ width, height: 900 }); await signIn(page, "administrator");
  await page.goto("/rooms"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zones & Rooms"); await building(page, "Furnace building 20"); await page.getByRole("button", { name: `Add room in A2-1, ${levelName}` }).click(); await box.getByLabel("Room name").fill(name); await expect(box.getByLabel("Building")).toHaveValue("F20"); await expect(box.getByLabel("Zone").first()).toHaveValue("A2-1"); await expect(box.getByLabel("Level")).toHaveValue(level); await expect(box.getByRole("button", { name: "Add room" })).toBeDisabled(); await box.getByRole("combobox", { name: /^Wall/ }).selectOption("back"); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/room-${n}.png` }); await box.getByRole("button", { name: "Add room" }).click(); await expect(box).toHaveCount(0); await expect(page.getByRole("link", { name })).toBeVisible();
  const room = box.getByRole("combobox", { name: /^Room/ }), wall = box.getByRole("combobox", { name: /^Wall/ }), position = box.getByRole("combobox", { name: /^Position/ });
  for (const [id, at] of [["B", "2"], ["A", "1"]] as const) { await page.goto("/equipment"); await page.getByRole("button", { name: "New equipment" }).click(); await box.getByLabel("Identifier").fill(`R${n}-${id}`); await expect(wall).toBeDisabled(); await room.selectOption({ label: name }); await expect(wall).toHaveValue("back"); await expect(position.locator("option[value='2']")).toHaveText(id === "A" ? `2 (R${n}-B)` : "2"); await position.selectOption(at); await noOverflow(page); await box.getByRole("button", { name: "Add equipment" }).click(); await expect(page.getByRole("heading", { level: 1 })).toHaveText(`R${n}-${id}`); await expect(page.getByRole("main")).toContainText(name); }
  await page.goto(`/locations?building=F20&zone=A2-1&level=${level}`); await expect(model).toHaveAttribute("data-ready", "true"); await expect(model.locator("a")).toHaveText([`2R${n}-B`, `1R${n}-A`].sort((a, b) => a.slice(1).localeCompare(b.slice(1)))); await expect(model.getByText(name)).toHaveCount(1); await expect(page.getByText("Back wall, 1")).toBeVisible(); await noOverflow(page);
  // From the round-about the back wall is seen head on, so 1 is left of 2.
  await page.getByRole("group", { name: "See from" }).getByRole("button", { name: "Front" }).click(); await page.waitForTimeout(700); if (process.env.SHOT) await model.screenshot({ path: `${process.env.SHOT}/room3d-${n}.png` }); const x = async (id: string) => (await model.getByRole("link", { name: `R${n}-${id}`, includeHidden: true }).boundingBox())!.x; expect(await x("A")).toBeLessThan(await x("B"));
  await page.getByRole("button", { name: "Edit", exact: true }).click(); const tag = model.getByRole("button", { name: `Edit R${n}-A`, exact: true }); for (let i = 0; i < 4 && !await tag.isVisible(); i++) { await page.getByRole("button", { name: "Zoom in" }).click(); await page.waitForTimeout(200); } await tag.click(); await position.selectOption("4"); await box.getByLabel("Reason or evidence").fill("Seen"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/editroom-${n}.png` }); await box.getByRole("button", { name: "Save changes" }).click(); await expect(box).toHaveCount(0); await expect(page.getByText("Back wall, 4")).toBeVisible();
  await page.goto(`/search?q=${encodeURIComponent(name)}`); await expect(page.getByRole("link", { name: new RegExp(`${name}.*2 items`) })).toBeVisible();
  // On the page itself: a panel goes onto another wall, with the next free number.
  await page.goto("/rooms?building=F20"); await expect(page.getByRole("button", { name: `Remove ${name}` })).toHaveCount(0); const back = page.getByRole("region", { name: `Back wall of ${name}` }), side = page.getByRole("region", { name: `Left wall of ${name}` }); await expect(back.getByRole("listitem")).toHaveText([`2R${n}-B`, `4R${n}-A`]); await expect(side).toContainText("No panels");
  await side.getByRole("button", { name: /^Add a panel/ }).click(); await box.getByLabel("Panel").selectOption({ label: `R${n}-A` }); await expect(position).toHaveValue("1"); await box.getByLabel("Reason or evidence").fill("Seen"); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/panel-${n}.png` }); await box.getByRole("button", { name: "Put on this wall" }).click(); await expect(box).toHaveCount(0); await expect(side.getByRole("listitem")).toHaveText([`1R${n}-A`]); await expect(back.getByRole("listitem")).toHaveText([`2R${n}-B`]); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/zones-${n}.png`, fullPage: true });
  // The corridor, seen from the entrance, and back to the wall.
  const aisle = page.getByRole("region", { name: `Corridor of ${name}` }); await expect(aisle).toContainText("No panels"); await aisle.getByRole("button", { name: /^Add a panel/ }).click(); await box.getByLabel("Panel").selectOption({ label: `R${n}-B` }); const part = box.getByRole("combobox", { name: /^Part of the corridor/ }); await expect(part.locator("option")).toHaveText(["Front (near end)", "Center", "Back (far end)", "Left side", "Right side"]);
  await part.selectOption("corridor_left"); await expect(box).toContainText("facing this side of the corridor"); await box.getByLabel("Reason or evidence").fill("Seen"); await noOverflow(page); await box.getByRole("button", { name: "Put in the corridor" }).click(); await expect(box).toHaveCount(0); await expect(aisle.getByRole("group", { name: "Corridor left" }).getByRole("listitem")).toHaveText([`1R${n}-B`]); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/aisle-${n}.png`, fullPage: true });
  await page.goto(`/locations?building=F20&zone=A2-1&level=${level}`); await expect(page.getByText("Corridor left, 1")).toBeVisible(); const bulk = page.getByRole("group", { name: "Place on a wall or in the corridor" }); await page.getByLabel(`Tick R${n}-B`).check(); await bulk.getByLabel("Reason or evidence").fill("Seen"); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/bulk-${n}.png`, fullPage: true }); await bulk.getByRole("button", { name: "Corridor back" }).click(); await expect(page.getByText("Corridor back", { exact: true })).toBeVisible(); await noOverflow(page);
  await page.goto("/rooms?building=F20");
  // A panel from elsewhere comes along with its place.
  await side.getByRole("button", { name: /^Add a panel/ }).click(); await box.getByLabel("Panel").selectOption({ label: "UT-DPG.3" }); await expect(box).toContainText("Moves it to Furnace building 20, zone A2-1"); await expect(position).toHaveValue("2"); await box.getByRole("button", { name: "Cancel" }).click(); await noOverflow(page); await page.context().clearCookies(); await signIn(page, "viewer"); await page.goto("/rooms?building=F20"); await expect(page.getByRole("link", { name })).toBeVisible(); await expect(page.getByRole("button", { name: /^Add |^Edit|^Make / })).toHaveCount(0); await expect(page.getByRole("region", { name: `Front wall of ${name}` })).toHaveCount(0);
});

test("the menu folds to icons, stays so, and is always complete on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await signIn(page, "administrator"); const model = page.getByTestId("site-model"), side = page.getByRole("complementary"), nav = page.getByRole("navigation", { name: "Main" }), wide = async () => (await model.boundingBox())!.width;
  await expect(model).toHaveAttribute("data-ready", "true"); const before = await wide();
  await page.getByRole("button", { name: "Collapse menu" }).click(); const expand = page.getByRole("button", { name: "Expand menu" }); await expect(expand).toBeFocused();
  expect((await side.boundingBox())!.width).toBeLessThan(80); expect(await wide()).toBeGreaterThan(before + 150); await expect.poll(() => model.locator("canvas").evaluate((c) => c.clientWidth)).toBeGreaterThan(before + 150);
  expect(await side.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0); await expect(side.getByRole("button", { name: "Sign out" })).toBeVisible(); await noOverflow(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/menu-narrow.png` });
  // Every page keeps its name for screen readers, and as a tip.
  await expect(nav.getByRole("link")).toHaveCount(10); await expect(nav.getByRole("link", { name: "Zones & Rooms" })).toHaveAttribute("title", "Zones & Rooms");
  await nav.getByRole("link", { name: "Equipment" }).click(); await expect(page).toHaveURL(/\/equipment$/); await page.reload(); await expect(expand).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 }); await page.getByRole("button", { name: "Open menu" }).click(); await expect(nav.getByText("Zones & Rooms")).toBeInViewport(); await expect(page.getByRole("dialog").getByText("Change password").first()).toBeVisible(); await noOverflow(page); await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 }); await expand.click(); expect((await side.boundingBox())!.width).toBeGreaterThan(200); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/menu-wide.png` });
  await page.reload(); await expect(page.getByRole("button", { name: "Collapse menu" })).toBeVisible();
});
