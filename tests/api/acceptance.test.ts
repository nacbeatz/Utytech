import { compassPoint, WALLS, wallBearing } from "@utilitytech/shared/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BASE_ROWS, registerPdf, ROW_3155, workbook } from "./fixtures.ts";
import { importFile, start } from "./harness.ts";
import { AuditLog, Circuit, Equipment, InsulationTest, RateLimitHit, SourceRecord } from "../../apps/api/src/models/index.ts";

let ctx: Awaited<ReturnType<typeof start>>, book: Buffer, registerId: string, bookId: string;
const NAME = "Lijst vertrekken.xlsx";
beforeAll(async () => {
  ctx = await start(); book = await workbook();
  const reg = await importFile(ctx, registerPdf(), "UT-E Panels.pdf"); registerId = reg._id;
  expect((await ctx.as("administrator").post(`/imports/${registerId}/commit`)).status).toBe(200);
  const job = await importFile(ctx, book, NAME); bookId = job._id;
  expect((await ctx.as("administrator").post(`/imports/${bookId}/commit`)).status).toBe(200);
});
afterAll(() => ctx.stop());
// The import limiter stays on; only its counters are reset between tests.
beforeEach(() => RateLimitHit.deleteMany({}));
const feeder = async () => (await ctx.as("viewer").get("/search?q=03.LA001")).body.circuits[0];

describe("specification §12 and §17", () => {
  it("search 03.LA001 returns the full row 3155 record first", async () => {
    const c = await feeder();
    expect(c).toMatchObject({
      exact: true, feederReference: "03.LA001", source: { equipmentId: "UT-MDP" }, destination: { equipmentId: "UT-DPG.3" },
      cable: { cableType: "XGB", rawSize: ROW_3155.E, conductorCount: 4, crossSectionMm2: 35, peMm2: 10 },
      protection: { ratedCurrentA: 80, deviceType: null }, latestTest: { recordedResult: "OK", resistanceOperator: ">", resistanceMOhm: 142 },
      sourceRecord: { workbook: NAME, worksheet: "Electrical Panels", row: 3155 },
    });
    expect(c.latestTest.testDate.slice(0, 10)).toBe("2026-09-01");
  });
  it("search UT-DPG.3 returns the equipment first; partial and location searches work", async () => {
    const v = ctx.as("viewer");
    expect((await v.get("/search?q=ut-dpg.3")).body.equipment[0]).toMatchObject({ equipmentId: "UT-DPG.3", exact: true });
    expect((await v.get("/search?q=UTB-Y3-0.0-FSS")).body.equipment[0].equipmentId).toBe("UT-DPG.3");
    expect((await v.get("/search?q=Pump%20room")).body.circuits[0].source.equipmentId).toBe("UT-DPG.3");
    expect((await v.get("/search?q=.*")).body.equipment).toHaveLength(0);
  });
  it("navigates UT-MDP -> 03.LA001 -> UT-DPG.3 and back over one circuit record", async () => {
    const v = ctx.as("viewer");
    const down = (await v.get("/equipment/UT-MDP/downstream")).body, up = (await v.get("/equipment/UT-DPG.3/upstream?depth=3")).body;
    const edge = down.circuits.find((c: any) => c.feederReference === "03.LA001");
    expect(edge.destination.equipmentId).toBe("UT-DPG.3");
    expect(up.circuits.find((c: any) => c._id === edge._id).source.equipmentId).toBe("UT-MDP");
    expect(up.equipment.map((e: any) => [e.equipmentId, e.level])).toEqual(expect.arrayContaining([["UT-MDP", 1], ["TR-DP1.1", 2]]));
  });
  it("the network includes outgoing circuits to unregistered loads and counts the rows it leaves out", async () => {
    const v = ctx.as("viewer"), g = (await v.get("/equipment/UT-DPG.3/downstream")).body;
    expect(g.loads.map((c: any) => [c.feederReference, c.destinationText, c.destination])).toEqual([["F1", "Pump room lighting", null], ["F2", "Socket outlets", null], ["F3", "Heater", null]]);
    expect(g.outgoingCount).toBe((await v.get("/equipment/UT-DPG.3/circuits")).body.total);
    const spare = (await v.get("/equipment/BH-DP.3/downstream")).body; expect(spare.loads).toEqual([]); expect(spare.outgoingCount).toBe(1);
    expect((await v.get("/equipment/UT-DPG.3/upstream")).body.loads).toEqual([]);
    const mdp = (await v.get("/equipment/UT-MDP/downstream")).body; expect(mdp.loads.some((c: any) => c.feederReference === "03.LA001")).toBe(false);
  });
  it("shows a main transformer as unverified supply everywhere, without changing the record", async () => {
    const v = ctx.as("viewer"), admin = ctx.as("administrator"), T = "TRF 3_2500kVA AF / Transfo T7369";
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 20: { A: "TR-DP9.9", B: "+20.BA001", C: T, G: 5000 }, 21: { A: "TR-DP9.9", B: "B01", C: "Voeding Transfo T1" } }), NAME);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    const get = async (p: string) => (await v.get(`/equipment/TR-DP9.9${p}`)).body;
    const [up, down, detail, list] = [await get("/upstream"), await get("/downstream"), await get(""), await get("/circuits")];
    expect(up.loads.map((c: any) => [c.destinationText, c.assumedSupply, c.verificationStatus])).toEqual([[T, true, "needs_review"]]);
    expect(down.loads.map((c: any) => c.destinationText)).toEqual(["Voeding Transfo T1"]); expect(down.outgoingCount).toBe(1);
    expect(detail.upstream.map((c: any) => c.destinationText)).toEqual([T]); expect(detail.outgoingCount).toBe(1); expect(list.total).toBe(1); expect(list.items[0].assumedSupply).toBe(false);
    expect((await get("/circuits?q=TRF")).total).toBe(0); expect((await v.get("/circuits?q=TRF")).body.total).toBe(1);
    expect((await v.get(`/circuits/${up.loads[0]._id}`)).body).toMatchObject({ source: { equipmentId: "TR-DP9.9" }, destination: null, destinationText: T, assumedSupply: true });
    await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("links a transformer to its panel only when serial number and panel name both agree", async () => {
    const v = ctx.as("viewer"), admin = ctx.as("administrator"), get = async (p: string) => (await v.get(p).expect(200)).body;
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 20: { A: "TR-DP9.5", B: "+20.BA001", C: "TRF 1_2500kVA AF - T7395", G: 5000 }, 21: { A: "TR-DP9.5", B: "B01", C: "Heater" }, 22: { A: "TR-DP9.4", B: "+20.BA001", C: "TRF 2_2500kVA AF - T7394" } }), NAME);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    const before = (await get("/dashboard")).unregisteredPanels, made: string[] = [];
    for (const [equipmentId, description] of [["TR 9.5", "Transformer 2500 kVA (KT-7395); feeds TR-DP9.5"], ["TR 9.4", "Transformer 2500 kVA (KT-7394); feeds TR-DP9.9"]]) made.push((await admin.post("/equipment").send({ equipmentId, category: "Transformer", description }).expect(201)).body._id);
    const detail = await get("/equipment/TR-DP9.5"), row = detail.upstream[0], up = await get("/equipment/TR-DP9.5/upstream"), down = await get("/equipment/TR%209.5/downstream?depth=2");
    expect(row).toMatchObject({ documentedSupply: true, supplyBasis: "register", assumedSupply: false, verificationStatus: "needs_review", source: { equipmentId: "TR 9.5" }, destination: { equipmentId: "TR-DP9.5" }, destinationText: "TRF 1_2500kVA AF - T7395" });
    expect(detail.outgoingCount).toBe(1); expect((await get("/equipment/TR-DP9.5/circuits")).items.map((c: any) => c.destinationText)).toEqual(["Heater"]);
    expect(up.loads).toEqual([]); expect(up.equipment.map((e: any) => e.equipmentId)).toEqual(["TR 9.5"]); expect(up.circuits.map((c: any) => c._id)).toEqual([row._id]);
    expect(down.equipment.map((e: any) => e.equipmentId)).toEqual(["TR-DP9.5"]); expect(down.outgoingCount).toBe(1);
    expect((await get("/equipment/TR%209.5")).outgoingCount).toBe(1); expect((await get("/equipment/TR%209.5/circuits?q=TRF")).items.map((c: any) => c.destination.equipmentId)).toEqual(["TR-DP9.5"]); expect((await get("/equipment/TR%209.5/circuits?q=heater")).total).toBe(0);
    // Same serial number, but the register names another panel: stays an unverified supply.
    expect((await get("/equipment/TR-DP9.4")).upstream[0]).toMatchObject({ documentedSupply: false, assumedSupply: true, source: { equipmentId: "TR-DP9.4" } });
    expect((await get("/dashboard")).unregisteredPanels).toBe(before); expect((await Circuit.findById(row._id).lean())!.destinationEquipmentId).toBeNull();
    for (const _id of made) await Equipment.deleteOne({ _id }); await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("links the warehouse transformer on the site owner's word, and says so", async () => {
    const v = ctx.as("viewer"), admin = ctx.as("administrator"), up = async (p: string) => (await v.get(`/equipment/${p}`).expect(200)).body.upstream[0];
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 20: { A: "TR-DP-AWH-1", B: "+01BA.001", C: "TRF 1_2500kVA AF - TR7859" }, 21: { A: "TR-DP9.3", B: "+01BA.001", C: "TRF 1_2500kVA AF - TR7859" } }), NAME);
    await admin.post(`/imports/${job._id}/commit`).expect(200); expect(await up("TR-DP-AWH-1")).toMatchObject({ documentedSupply: false, supplyBasis: null });
    const made = (await admin.post("/equipment").send({ equipmentId: "TR WAREHOUSE", category: "Transformer", description: "Warehouse transformer 2500 kVA 26/0.4 kV" }).expect(201)).body._id;
    expect(await up("TR-DP-AWH-1")).toMatchObject({ documentedSupply: true, supplyBasis: "site_owner", verificationStatus: "needs_review", source: { equipmentId: "TR WAREHOUSE" }, destination: { equipmentId: "TR-DP-AWH-1" } });
    expect(await up("TR-DP9.3")).toMatchObject({ documentedSupply: false, assumedSupply: true });
    await Equipment.deleteOne({ _id: made }); await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("links GEN1 to GEN4 on the synchronization panel only, on the site owner's word", async () => {
    const v = ctx.as("viewer"), admin = ctx.as("administrator"), up = async (p: string) => (await v.get(`/equipment/${encodeURIComponent(p)}/upstream`).expect(200)).body;
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 20: { A: "SYNCHRONIZATION PANEL", B: "07.BA001", C: "GEN1" }, 21: { A: "SYNCHRONIZATION PANEL", B: "06.BA001", C: "GEN2" }, 22: { A: "SYNC-8", B: "07.BA001", C: "GEN1" } }), NAME);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    const made = (await admin.post("/equipment").send({ equipmentId: "GENERATOR-1", category: "Generator", description: "Standby diesel generator 2250 kVA" }).expect(201)).body._id, sync = await up("SYNCHRONIZATION PANEL"), other = await up("SYNC-8");
    expect(sync.circuits.map((c: any) => [c.source.equipmentId, c.destination.equipmentId, c.feederReference, c.supplyBasis])).toEqual([["GENERATOR-1", "SYNCHRONIZATION PANEL", "07.BA001", "site_owner"]]);
    expect(sync.loads.map((c: any) => c.destinationText)).toEqual(["GEN2"]); expect(other.circuits).toEqual([]); expect(other.loads.map((c: any) => c.assumedSupply)).toEqual([true]);
    await Equipment.deleteOne({ _id: made }); await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("lists a panel's own incomer row under its supply, not among its outgoing circuits", async () => {
    const v = ctx.as("viewer"), admin = ctx.as("administrator"), T = "Incomer from TR-DP1.2";
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 20: { A: "TR-DP9.8", B: "+01.BA001", C: T, G: 1600 }, 21: { A: "TR-DP9.8", B: "B01", C: "Heater" }, 22: { A: "TR-DP9.8", B: "B02", C: "Spare Inlet TR-DPS" }, 23: { A: "TR-DPS", B: "08.BA001", C: "TR-DP9.8" }, 24: { A: "TR-DPS", B: "09.BA001", C: "PFC unit" } }), NAME);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    const get = async (p: string) => (await v.get(`/equipment/TR-DP9.8${p}`)).body;
    const [detail, list, up, down] = [await get(""), await get("/circuits"), await get("/upstream"), await get("/downstream")];
    expect(detail.upstream.map((c: any) => [c.destinationText, c.incomerRow, c.assumedSupply, c.standby])).toEqual([["TR-DP9.8", false, false, true], [T, true, false, false], ["Spare Inlet TR-DPS", true, false, true]]);
    expect((await v.get("/equipment/TR-DPS/circuits")).body.items.filter((c: any) => ["TR-DP9.8", "PFC unit"].includes(c.destinationText)).map((c: any) => [c.destinationText, c.standby]).sort()).toEqual([["PFC unit", false], ["TR-DP9.8", true]]);
    expect(list.items.map((c: any) => c.destinationText).sort()).toEqual(["Heater"]); expect(detail.outgoingCount).toBe(1); expect(down.outgoingCount).toBe(1);
    expect(up.loads).toEqual([]); expect(down.loads.map((c: any) => c.destinationText)).toEqual(["Heater"]);
    await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("warns about unknown and unverified locations", async () => {
    const v = ctx.as("viewer");
    expect((await v.get("/equipment/IN-UP/location")).body).toEqual({ location: null, verified: false, warning: "Location unknown" });
    expect((await v.get("/equipment/UT-DPG.3/location")).body).toMatchObject({ verified: false, location: { code: "UTB-Y3-0.0-FSS", description: "Level 0.0 | Fire Supression System Room" }, warning: expect.stringMatching(/not verified/) });
  });
  it("sorts located equipment into buildings, zones and levels", async () => {
    const m = (await ctx.as("viewer").get("/locations/map").expect(200)).body, at = (id: string) => m.items.find((i: any) => i.equipmentId === id);
    expect(m.buildings.slice(0, 3).map((b: any) => [b.code, b.zones, b.levels])).toEqual([["UTB", ["Y1", "Y2", "Y3", "Y4"], [9, 5.5, 0, -3.7]], ["F10", ["A1", "A2-1", "A2-2", "A3", "A4"], [9, 5.5, 0]], ["F20", ["A1", "A2-1", "A2-2", "A3", "A4"], [9, 5.5, 0]]]);
    expect(at("UT-MDP")).toMatchObject({ building: "UTB", zone: "Y1", levelM: 5.5, room: "LVR", place: "Low voltage room" }); expect(at("IN-UP")).toBeUndefined();
    expect(m.missing).toBe((await ctx.as("viewer").get("/equipment?location=missing")).body.total);
    expect(m.buildings.find((b: any) => b.code === "BRG")).toEqual({ code: "BRG", name: "Bridges between F10 and Utility", zones: ["B1", "B2", "B3", "B4"], levels: [9] });
  });
  it("splits tightly spaced register rows and joins wrapped ones", async () => {
    expect((await ctx.as("viewer").get("/equipment/TR-DP1.1")).body).toMatchObject({ description: "Main LV distribution panel 400/230 V - couples to TR- DPS / neighbours", voltage: "400/230 V" });
    expect((await ctx.as("viewer").get("/equipment/UT-MDP")).body).toMatchObject({ documentedType: "Distribution panel", category: "MDP", voltage: null });
    expect((await ctx.as("viewer").get("/equipment/UT-MDP")).body.provenance.voltage).toBeUndefined();
    expect((await ctx.as("viewer").get("/equipment/IN-UP")).body.ratedPowerKw).toBe(6);
  });
  it("marks every test as historical", async () => {
    const c = await feeder(), tests = (await ctx.as("viewer").get(`/circuits/${c._id}/insulation-tests`)).body.items;
    expect(tests).toHaveLength(1); expect(tests[0]).toMatchObject({ historical: true, rawValue: ROW_3155.Q, sourceRecord: { row: 3155 } });
  });
  it("every imported value keeps workbook, worksheet, row and cell", async () => {
    const d = (await ctx.as("viewer").get(`/circuits/${(await feeder())._id}`)).body;
    expect(d.evidence[0]).toMatchObject({ workbook: NAME, worksheet: "Electrical Panels", row: 3155 });
    expect(d.evidence[0].cells.find((c: any) => c.cell === "P3155").comment).toBe("Checked by technician");
    expect(d.protection.provenance.ratedCurrentA).toMatchObject({ raw: 80, cell: "G3155", sourceRecordId: d.evidence[0]._id });
    for (const m of [Circuit]) for (const doc of await m.find().lean()) for (const p of Object.values(doc.provenance ?? {}) as any[]) expect(p.cell && await SourceRecord.exists({ _id: p.sourceRecordId })).toBeTruthy();
    const merged = (await ctx.as("viewer").get("/search?q=Socket%20outlets")).body.circuits[0];
    expect((await ctx.as("viewer").get(`/circuits/${merged._id}`)).body.evidence[0].cells.find((c: any) => c.cell === "V11")).toMatchObject({ mergedRange: "V10:V11", raw: "2x25A 30mA" });
  });
  it("dashboard totals come from the database", async () => {
    const d = (await ctx.as("viewer").get("/dashboard")).body;
    expect(d).toMatchObject({ equipment: await Equipment.countDocuments({}), circuits: 9, connections: 2, missingLocations: 4, testsNeedingReview: 3 });
    expect(d.possibleDuplicates).toEqual([]);
  });
  it("the dashboard counts circuits to unregistered panels, transformers and busbars, not end loads or supplies", async () => {
    const count = async () => (await ctx.as("viewer").get("/dashboard").expect(200)).body.unregisteredPanels, before = await count(), source = await Equipment.findOne({ equipmentId: "UT-MDP" }).lean(), panel = await Equipment.findOne({ equipmentId: "UT-DPG.3" }).lean();
    const add = (n: number, c: object) => Circuit.create({ recordKey: `count#${n}`, sourceEquipmentId: source!._id, kind: "load", ...c } as any);
    try {
      await add(1, { destinationText: "Office lighting" }); await add(2, { destinationText: "TRF 9_2500kVA AF" }); await add(3, { destinationText: "LIFT 99 PANEL", kind: "spare" }); await add(4, { destinationText: "LIFT 98 PANEL", destinationEquipmentId: panel!._id }); await add(5, { destinationText: "STIRRER PANEL 9", fedType: "motor" });
      expect(await count()).toBe(before);
      // Names that only look like a panel, a busbar inside its own panel and an arriving supply.
      await add(9, { destinationText: "UT-COMP9.9-6 (ZR700 VSD) (BACK-UP)" }); await add(10, { destinationText: "PANEL ROOM PF09, HALLWAY PF11" }); await add(11, { destinationText: "200A BUSBAR IN THE PANEL" }); await add(12, { feederReference: "Aankomst (onbenoemd)", destinationText: "PCAB/ F10/F1- MDP-9/9N" });
      expect(await count()).toBe(before);
      await add(6, { destinationText: "LIFT 97 PANEL" }); await add(7, { destinationText: "FH-99-1.1 Transformer" }); await add(8, { destinationText: "Rail QX", fedType: "busbar" }); await add(13, { destinationText: "XX-UP9.1" });
      expect(await count()).toBe(before + 4);
    } finally { await Circuit.deleteMany({ recordKey: /^count#/ }); }
  });
});

describe("import pipeline", () => {
  it("importing the same workbook again changes nothing", async () => {
    const before = [await Circuit.countDocuments(), await Equipment.countDocuments(), await InsulationTest.countDocuments(), await SourceRecord.countDocuments()];
    const job = await importFile(ctx, book, NAME);
    expect(job.summary.counts).toEqual({ unchanged: 9, skip: 1 });
    await ctx.as("administrator").post(`/imports/${job._id}/commit`).expect(200);
    expect([await Circuit.countDocuments(), await Equipment.countDocuments(), await InsulationTest.countDocuments(), await SourceRecord.countDocuments()]).toEqual(before);
    await ctx.as("administrator").post(`/imports/${job._id}/revert`).send({ reason: "no-op" }).expect(200);
  });
  it("conflicting data blocks the commit until reviewed, then versions and reverses cleanly", async () => {
    const admin = ctx.as("administrator"), original = await feeder();
    const changed = await workbook({ ...BASE_ROWS, 3155: { ...ROW_3155, G: 100, Q: "> 90 M\u2126", R: new Date("2026-10-20") } });
    const job = await importFile(ctx, changed, NAME);
    expect(job.summary.counts.conflict).toBe(1);
    const row = (await admin.get(`/imports/${job._id}/preview?action=conflict`)).body.items[0];
    expect(row.diff).toEqual(expect.arrayContaining([{ field: "ratedCurrent", before: 80, after: 100, cell: "G3155" }]));
    expect((await admin.post(`/imports/${job._id}/commit`)).body.error.code).toBe("unresolved_conflicts");
    expect((await feeder()).protection.ratedCurrentA).toBe(80);
    await ctx.as("engineer").post(`/imports/${job._id}/resolve`).send({ rowIds: [row._id], decision: "accept_new", reason: "Breaker replaced" }).expect(200);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    const after = (await admin.get(`/circuits/${original._id}`)).body;
    expect(after).toMatchObject({ protection: { ratedCurrentA: 100 }, destination: { equipmentId: "UT-DPG.3" } });
    expect(after.tests.map((x: any) => x.resistanceMOhm)).toEqual([90, 142]);
    expect(after.evidence.map((e: any) => e.version)).toEqual([2, 1]);
    expect((await admin.post(`/imports/${bookId}/revert`).send({ reason: "x" })).body.error.code).toBe("later_import");
    await admin.post(`/imports/${job._id}/revert`).send({ reason: "Wrong file" }).expect(200);
    const back = (await admin.get(`/circuits/${original._id}`)).body;
    expect(back.protection.ratedCurrentA).toBe(80); expect(back.tests).toHaveLength(1); expect(back.evidence).toHaveLength(1); expect(back.revision).toBe(0);
  });
  it("keep_existing leaves the record alone", async () => {
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 3155: { ...ROW_3155, G: 999 } }), NAME), admin = ctx.as("administrator");
    await admin.post(`/imports/${job._id}/resolve`).send({ all: true, decision: "keep_existing", reason: "Typo in sheet" }).expect(200);
    await admin.post(`/imports/${job._id}/commit`).expect(200);
    expect((await feeder()).protection.ratedCurrentA).toBe(80);
    await admin.post(`/imports/${job._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("a validation made before another commit is refused as stale", async () => {
    const admin = ctx.as("administrator"), a = await importFile(ctx, book, "a.xlsx"), b = await importFile(ctx, book, "b.xlsx");
    await admin.post(`/imports/${a._id}/commit`).expect(200);
    expect((await admin.post(`/imports/${b._id}/commit`)).body.error.code).toBe("stale_validation");
    await admin.post(`/imports/${a._id}/revert`).send({ reason: "cleanup" }).expect(200);
  });
  it("rejects non-workbooks, wrong types and incomplete mappings", async () => {
    const admin = ctx.as("administrator");
    await admin.post("/imports/upload").attach("file", Buffer.from("<html></html>"), "x.xlsx").expect(415);
    await admin.post("/imports/upload").attach("file", Buffer.from("PK\x03\x04 xl/workbook.xml", "latin1"), "x.xlsx").expect(422);
    const up = await admin.post("/imports/upload").attach("file", book, NAME);
    await admin.post(`/imports/${up.body._id}/validate`).send({ mapping: { panel: "A" } }).expect(422);
    await admin.post(`/imports/${up.body._id}/commit`).expect(409);
  });
});

describe("technical corrections", () => {
  it("administrator edits keep raw values, need the current revision, and are audited", async () => {
    const admin = ctx.as("administrator"), c = await feeder();
    const body = { revision: c.revision, reason: "Read from nameplate", protection: { deviceType: "MCCB" } };
    const res = await admin.patch(`/circuits/${c._id}`).send(body).expect(200);
    expect(res.body.protection).toMatchObject({ deviceType: "MCCB", ratedCurrentA: 80, provenance: { deviceType: { status: "verified" }, ratedCurrentA: { raw: 80, status: "interpreted" } } });
    await admin.patch(`/circuits/${c._id}`).send(body).expect(409);
    expect(await AuditLog.findOne({ action: "circuit.update", entityId: c._id }).lean()).toMatchObject({ reason: "Read from nameplate", userName: "administrator" });
  });
  it("an administrator adds a missing feeder number, and later workbooks neither erase nor duplicate it", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), name = "Coupling TR-DP1.3";
    const get = async () => { const all = (await v.get(`/circuits?q=${encodeURIComponent(name)}`)).body; expect(all.total).toBe(1); return (await v.get(`/circuits/${all.items[0]._id}`)).body; };
    const c = await get(); expect(c).toMatchObject({ feederReference: null, flags: expect.arrayContaining(["no_feeder_reference"]) });
    const body = (feederReference: string | null, revision: number) => ({ revision, reason: "Read from label", feederReference });
    expect((await admin.patch(`/circuits/${c._id}`).send(body("+19ba.001", 0))).body.error.code).toBe("feeder_in_use");
    const done = (await admin.patch(`/circuits/${c._id}`).send({ ...body("+20.BA001", 0), cable: { lengthM: 12 } }).expect(200)).body;
    expect(done).toMatchObject({ feederReference: "+20.BA001", cable: { lengthM: 12 }, provenance: { feederReference: { raw: null, status: "verified", note: "administrator: Read from label" } } });
    expect(done.flags).not.toContain("no_feeder_reference"); expect(done.evidence[0].cells.some((x: any) => x.field === "feeder")).toBe(false);
    expect((await v.get("/search?q=20.BA001")).body.circuits[0]._id).toBe(c._id);
    const load = async (row: object, count: object) => { const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 6: row }), NAME); expect(job.summary.counts).toMatchObject(count); expect(job.summary.counts.create ?? 0).toBe(0); expect(job.summary.missingFromFile).toBe(0);
      await admin.post(`/imports/${job._id}/resolve`).send({ all: true, decision: "accept_new", reason: "New issue" }).expect(200); await admin.post(`/imports/${job._id}/commit`).expect(200); return job; };
    const blank = await load({ ...BASE_ROWS[6], F: 40 }, { conflict: 1 }); expect(await get()).toMatchObject({ _id: c._id, feederReference: "+20.BA001", cable: { lengthM: 40 } });
    await admin.post(`/imports/${blank._id}/revert`).send({ reason: "cleanup" }).expect(200); expect((await get()).cable.lengthM).toBe(12);
    const filled = await load({ ...BASE_ROWS[6], B: "+20.BA001" }, { conflict: 1 }); expect(await get()).toMatchObject({ _id: c._id, feederReference: "+20.BA001" });
    await admin.post(`/imports/${filled._id}/revert`).send({ reason: "cleanup" }).expect(200);
    const undone = (await admin.patch(`/circuits/${c._id}`).send(body(null, (await get()).revision)).expect(200)).body; expect(undone.feederReference).toBeNull(); expect(undone.flags).toContain("no_feeder_reference");
  });
  it("location stays unverified until an administrator verifies it", async () => {
    await ctx.as("electrician").post(`/equipment/${(await ctx.as("viewer").get("/equipment/UT-DPG.3")).body._id}/location-reports`).send({ note: "Panel is in the next room" }).expect(201);
    const e = (await ctx.as("viewer").get("/equipment/UT-DPG.3")).body;
    expect(e).toMatchObject({ locationVerified: false, locationReports: [{ status: "open" }] });
    const r = await ctx.as("administrator").patch(`/equipment/${e._id}/location`).send({ revision: e.revision, reason: "Site visit", code: e.location.code, description: e.location.description, verify: true }).expect(200);
    expect(r.body).toMatchObject({ locationVerified: true, locationReports: [{ status: "closed" }] });
  });
  it("an administrator places panels on walls, all or none, and a move clears the wall", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), get = async (id: string) => (await v.get(`/equipment/${id}`)).body, a = await get("TR-DP1.1"), b = await get("UT-MDP"), none = await get("IN-UP");
    const send = (items: any[], wall: any = "left", more = {}) => admin.post("/locations/walls").send({ items: items.map((e) => ({ id: e._id, revision: e.revision })), wall, reason: "Seen on site", ...more }), walls = async () => [(await get("TR-DP1.1")).wall ?? null, (await get("UT-MDP")).wall ?? null];
    await send([a, { ...b, revision: b.revision + 1 }]).expect(409); expect((await send([a, none]).expect(409)).body.error.code).toBe("no_location"); await send([a, { _id: "a".repeat(24), revision: 0 }]).expect(404);
    for (const bad of [[[a], "north"], [[a, a], "left"], [[], "left"], [[a], "left", { extra: 1 }], [[a], { $ne: null }]] as any) await send(bad[0], bad[1], bad[2]).expect(400);
    expect(await walls()).toEqual([null, null]);
    await send([a, b]).expect(200); expect(await walls()).toEqual(["left", "left"]); await send([a]).expect(409);
    expect((await v.get("/locations/map")).body.items.find((i: any) => i.equipmentId === "UT-MDP")).toMatchObject({ wall: "left", revision: b.revision + 1, verified: b.locationVerified });
    expect(await AuditLog.findOne({ action: "location.wall", entityId: b._id }).lean()).toMatchObject({ reason: "Seen on site", userName: "administrator", changes: { before: null, after: "left" } });
    const place = (e: any, more: object) => admin.patch(`/equipment/${e._id}/location`).send({ revision: e.revision, reason: "Moved", code: e.location.code, description: e.location.description, ...more });
    expect((await place(await get("UT-MDP"), {}).expect(200)).body.wall).toBe("left"); expect((await place(await get("UT-MDP"), { wall: "back" }).expect(200)).body.wall).toBe("back");
    expect((await place(await get("UT-MDP"), { code: "UTB-Y2-5.5-LVR" }).expect(200)).body.wall).toBeNull(); await place(await get("UT-MDP"), { code: null, description: null, wall: "left" }).expect(400);
    await place(await get("UT-MDP"), { code: b.location.code, description: b.location.description }).expect(200); await send([await get("TR-DP1.1")], null).expect(200); expect(await walls()).toEqual([null, null]);
  });
  it("the compass follows the site plan until an administrator saves or removes a reading", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"); expect((await v.get("/site")).body).toEqual({ heading: 90 }); expect(WALLS.map((w) => compassPoint(wallBearing(w, 90)))).toEqual(["West", "East", "North", "South"]);
    await v.patch("/site").send({ heading: 10, reason: "x" }).expect(403); expect((await v.get("/site")).body).toEqual({ heading: 90 });
    for (const heading of [360, -1, 1.5, "90"]) await admin.patch("/site").send({ heading, reason: "x" }).expect(400);
    await admin.patch("/site").send({ heading: 270, reason: "Phone compass" }).expect(200); expect((await v.get("/site")).body).toEqual({ heading: 270 });
    expect(await AuditLog.findOne({ action: "site.heading" }).lean()).toMatchObject({ changes: { before: 90, after: 270 }, reason: "Phone compass" });
    // Facing west at the round-about: the front wall faces east, the left one south.
    expect(WALLS.map((w) => compassPoint(wallBearing(w, 270)))).toEqual(["East", "West", "South", "North"]); expect(compassPoint(wallBearing("front", 170))).toBe("North");
    await admin.patch("/site").send({ heading: null, reason: "cleanup" }).expect(200); expect((await v.get("/site")).body).toEqual({ heading: null });
  });
  it("shows the room and ratings that stand only in a text, without storing them", async () => {
    const admin = ctx.as("administrator"), get = async () => (await ctx.as("viewer").get("/equipment/IN-UP")).body, e = await get(); expect(e.stated).toMatchObject({ place: null, locationNote: null });
    const send = (revision: number, code: string | null, description: string | null) => admin.patch(`/equipment/${e._id}/location`).send({ revision, reason: "Register", code, description }).expect(200);
    const r = (await send(e.revision, "F10-A2-5.5", "Level 5.5 | Cold end +5.5, near stairs PF27 / PS33")).body; expect(r).toMatchObject({ location: { room: null, roomName: null, uncertain: [] }, stated: { place: "Cold end +5.5, near stairs PF27 / PS33" } });
    // Recorded without its part, so A2 itself is listed too.
    expect((await ctx.as("viewer").get("/locations/map")).body.buildings.find((b: any) => b.code === "F10").zones).toEqual(["A1", "A2", "A2-1", "A2-2", "A3", "A4"]);
    await admin.patch(`/equipment/${e._id}`).send({ revision: r.revision, reason: "x", category: "UPS", description: "Utility UPS (120 kVA per SLD), 400/230 V" }).expect(200); expect(await get()).toMatchObject({ voltage: null, stated: { voltage: "400/230 V", power: "120 kVA" } });
    await admin.patch(`/equipment/${e._id}`).send({ revision: r.revision + 1, reason: "cleanup", category: e.category, description: e.description }).expect(200); await send(r.revision + 2, null, null); expect((await get()).location).toBeNull();
  });
  it("finds rooms by any of their words, and their equipment with them", async () => {
    const v = ctx.as("viewer"), find = async (q: string) => (await v.get(`/search?q=${encodeURIComponent(q)}`).expect(200)).body;
    const r = await find("voltage UTB room"); expect(r.rooms).toEqual([expect.objectContaining({ building: "UTB", zone: "Y1", levelM: 5.5, room: "LVR", place: "Low voltage room", count: 2 })]); expect(r.equipment.map((e: any) => e.equipmentId).sort()).toEqual(["TR-DP1.1", "UT-MDP"]); expect(r.equipment[0].location.place).toBe("Low voltage room");
    expect((await find("voltage nowhere")).rooms).toEqual([]); expect((await find(".*")).rooms).toEqual([]); expect((await v.get("/equipment?q=low%20voltage").expect(200)).body.items.map((e: any) => e.equipmentId)).toEqual(["TR-DP1.1", "UT-MDP"]);
  });
  it("a renamed panel keeps its old name for search, circuits and later imports", async () => {
    const admin = ctx.as("administrator"), get = async (n: string) => (await ctx.as("viewer").get(`/equipment/${encodeURIComponent(n)}`)).body, e = await get("UT-DPG.3"), total = (await ctx.as("viewer").get("/dashboard")).body.equipment;
    const send = async (more: object) => admin.patch(`/equipment/${e._id}`).send({ revision: (await get(e._id)).revision, reason: "New label", ...more });
    for (const used of ["ut-mdp", " UT-MDP "]) expect((await send({ equipmentId: used })).body.error.code).toBe("name_in_use"); expect((await send({ equipmentId: " " })).status).toBe(400);
    const r = await send({ equipmentId: "UT-DPG.3 NEW" }); expect(r.status).toBe(200); expect(r.body).toMatchObject({ equipmentId: "UT-DPG.3 NEW", aliases: ["UT-DPG.3"], provenance: { equipmentId: { note: "administrator: New label" } } });
    expect((await get("ut-dpg.3"))._id).toBe(e._id); expect((await feeder()).destination.equipmentId).toBe("UT-DPG.3 NEW"); expect((await admin.post("/equipment").send({ equipmentId: "UT-DPG.3", category: "DP" })).body.error.code).toBe("name_in_use");
    for (const [buf, name] of [[registerPdf(), "UT-E Panels.pdf"], [book, NAME]] as const) expect((await importFile(ctx, buf, name)).summary.counts.create ?? 0).toBe(0);
    expect(await AuditLog.findOne({ action: "equipment.update", entityId: e._id }).sort({ at: -1 }).lean()).toMatchObject({ changes: { equipmentId: { before: "UT-DPG.3", after: "UT-DPG.3 NEW" } } });
    expect((await send({ equipmentId: "UT-DPG.3", aliases: e.aliases })).body).toMatchObject({ equipmentId: "UT-DPG.3" }); await send({ aliases: e.aliases }); expect((await get("UT-DPG.3")).aliases).toEqual(e.aliases); expect((await ctx.as("viewer").get("/dashboard")).body.equipment).toBe(total);
  });
  it("new equipment can start with a place, which stays unverified", async () => {
    const eng = ctx.as("engineer"), body = { equipmentId: "UT-NEW.1", category: "DP", location: { code: "UTB-Y1-5.5-LVR", description: "By the door" }, wall: "back" };
    expect((await eng.post("/equipment").send({ ...body, location: null })).status).toBe(400); expect((await eng.post("/equipment").send({ ...body, location: { code: "x", verified: true } })).status).toBe(400); expect((await eng.post("/equipment").send({ ...body, locationVerified: true })).status).toBe(400);
    const r = (await eng.post("/equipment").send(body).expect(201)).body; expect(r).toMatchObject({ wall: "back", locationVerified: false, verificationStatus: "needs_review", location: { building: "UTB", zone: "Y1", levelM: 5.5 }, provenance: { locationId: { status: "needs_review", note: "engineer: entered with the new record" } } });
    expect((await eng.post("/equipment").send({ ...body, equipmentId: "ut-new.1" })).body.error.code).toBe("name_in_use"); await Equipment.deleteOne({ _id: r._id });
  });
  it("rooms give their place to equipment, and each place on a wall belongs to one panel", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), base = { name: "Pump room", building: "UTB", zone: "Y2", levelM: 0, wall: "back" }, code = async (p: Promise<any>) => { const r = await p; return [r.status, r.body.error?.code]; };
    for (const bad of [{ zone: "A1" }, { zone: null }, { levelM: 1 }, { building: "XXX" }, { wall: "roof" }, { name: " " }, { extra: 1 }, { building: "BAH", zone: "Y1" }]) expect((await admin.post("/rooms").send({ ...base, ...bad })).status, JSON.stringify(bad)).toBe(400);
    const room = (await admin.post("/rooms").send(base).expect(201)).body, other = (await admin.post("/rooms").send({ ...base, name: "Fan room", zone: "Y3", wall: "front" }).expect(201)).body; expect(await code(admin.post("/rooms").send({ ...base, name: "PUMP ROOM" }) as any)).toEqual([409, "room_exists"]);
    const make = async (n: string, more: object) => admin.post("/equipment").send({ equipmentId: n, category: "DP", ...more }), a = (await make("RM-A", { roomId: room._id, wall: "back", position: 1 })).body;
    expect(a).toMatchObject({ room: { name: "Pump room" }, wall: "back", position: 1, locationVerified: false, location: { building: "UTB", zone: "Y2", levelM: 0, uncertain: [] }, provenance: { roomId: { status: "needs_review" } } });
    expect(await code(make("RM-B", { roomId: room._id, wall: "back", position: 1 }) as any)).toEqual([409, "position_taken"]); for (const bad of [{ position: 21 }, { position: 0 }, { wall: null, position: 2 }, { roomId: null, position: null }]) expect((await make("RM-B", { roomId: room._id, wall: "back", position: 2, ...bad })).status, JSON.stringify(bad)).toBe(400); expect((await make("RM-B", { roomId: "a".repeat(24) })).status).toBe(404);
    const b = (await make("RM-B", { roomId: other._id, wall: "back", position: 1 })).body, put = async (id: string, more: object) => admin.patch(`/equipment/${id}`).send({ revision: (await v.get(`/equipment/${id}`)).body.revision, reason: "Seen", ...more });
    // Another room: the place follows, the old wall and number do not.
    expect(await code(put(b._id, { roomId: room._id, wall: "back", position: 1 }))).toEqual([409, "position_taken"]); expect((await v.get("/equipment/RM-B")).body.room.name).toBe("Fan room");
    const moved = (await put(b._id, { roomId: room._id })).body; expect(moved).toMatchObject({ room: { name: "Pump room" }, wall: null, position: null, location: { zone: "Y2" } }); expect((await put(b._id, { wall: "back", position: 2 })).body.position).toBe(2);
    // Two panels can swap places in one step, but nobody can take the place of a third.
    const rev = async () => Object.fromEntries((await v.get("/locations/map")).body.items.map((i: any) => [i.equipmentId, i])) as any, m = await rev(), walls = async (ids: string[], from: number, wall = "back") => { const now = await rev(); return admin.post("/locations/walls").send({ items: ids.map((i) => ({ id: now[i]._id, revision: now[i].revision })), wall, from, reason: "Seen" }); };
    expect(m["RM-A"]).toMatchObject({ place: "Pump room", roomId: room._id, position: 1, wall: "back" }); expect((await walls(["RM-B", "RM-A"], 1)).status).toBe(200); let now = await rev(); expect([now["RM-B"].position, now["RM-A"].position]).toEqual([1, 2]);
    expect(await code(walls(["RM-A"], 1))).toEqual([409, "position_taken"]); now = await rev(); expect(now["RM-A"].position).toBe(2); expect((await walls(["RM-A", "RM-B"], 20)).status).toBe(400); expect((await walls(["RM-A"], 4, "left")).status).toBe(200); expect((await rev())["RM-A"]).toMatchObject({ wall: "left", position: 4 });
    // The corridor is a place of its own: the same number as on a wall is free there, but it holds one panel too.
    expect((await walls(["RM-A"], 2, "corridor_left")).status).toBe(200); expect((await rev())["RM-A"]).toMatchObject({ wall: "corridor_left", position: 2 }); expect(await code(put(b._id, { wall: "corridor_left", position: 2 }))).toEqual([409, "position_taken"]); expect((await put(b._id, { wall: "corridor_center", position: 2 })).body).toMatchObject({ wall: "corridor_center", position: 2 });
    for (const wall of ["corridor", "corridor_top", "center", "middle"]) { expect((await put(b._id, { wall })).status, wall).toBe(400); expect((await walls(["RM-A"], 1, wall)).status, wall).toBe(400); }
    const aisle = (await admin.post("/rooms").send({ ...base, name: "MV corridor", wall: "corridor_back" }).expect(201)).body; expect(aisle.wall).toBe("corridor_back"); expect((await admin.delete(`/rooms/${aisle._id}`).send({ revision: 0, reason: "x" })).status).toBe(204); expect((await walls(["RM-A"], 4, "left")).status).toBe(200); expect((await put(b._id, { wall: "back", position: 1 })).status).toBe(200);
    // Search, the list and the room itself.
    expect((await v.get("/search?q=pump%20utility")).body).toMatchObject({ rooms: [{ place: "Pump room", count: 2, zone: "Y2" }], equipment: [{ equipmentId: "RM-A", location: { place: "Pump room" } }, { equipmentId: "RM-B" }] }); expect((await v.get("/equipment?q=pump")).body.total).toBe(2);
    expect(await code(admin.delete(`/rooms/${room._id}`).send({ revision: 0, reason: "x" }) as any)).toEqual([409, "room_in_use"]); expect(await code(admin.patch(`/rooms/${room._id}`).send({ ...base, zone: "Y1", revision: 0, reason: "x" }) as any)).toEqual([409, "room_in_use"]);
    expect((await admin.patch(`/rooms/${room._id}`).send({ ...base, name: "Pumps", wall: "left", revision: 0, reason: "x" }).expect(200)).body).toMatchObject({ name: "Pumps", wall: "left", revision: 1 }); expect(await code(admin.patch(`/rooms/${room._id}`).send({ ...base, revision: 0, reason: "x" }) as any)).toEqual([409, "record_changed"]); expect((await v.get("/equipment/RM-A")).body.room.name).toBe("Pumps");
    // Leaving the zone means leaving the room; another text for the same place does not.
    const loc = async (n: string, c: string, d: string | null) => (await admin.patch(`/equipment/${n === "RM-A" ? a._id : b._id}/location`).send({ revision: (await rev())[n].revision, reason: "x", code: c, description: d }).expect(200)).body;
    expect(await loc("RM-A", "UTB-Y2-0.0", "By the door")).toMatchObject({ room: { name: "Pumps" }, wall: "left", position: 4 }); expect(await loc("RM-A", "UTB-Y1-0.0", null)).toMatchObject({ room: null, wall: null, position: null });
    expect((await put(b._id, { roomId: null })).body).toMatchObject({ room: null, wall: null, position: null, location: { zone: "Y2" } }); await admin.delete(`/rooms/${room._id}`).send({ revision: 1, reason: "x" }).expect(204); await admin.delete(`/rooms/${other._id}`).send({ revision: 0, reason: "x" }).expect(204); expect((await v.get("/locations/map")).body.rooms).toEqual([]);
    expect((await AuditLog.find({ entity: "room" }).lean()).map((l) => l.action).sort()).toEqual(["room.create", "room.create", "room.create", "room.delete", "room.delete", "room.delete", "room.update"]); for (const x of [a, b]) await Equipment.deleteOne({ _id: x._id });
  });
  it("a room named in the documents can take its equipment along", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), before = (await v.get("/locations/map")).body.items.filter((i: any) => i.place === "Low voltage room"); expect(before).toHaveLength(2);
    const room = (await admin.post("/rooms").send({ name: "LV room", building: "UTB", zone: "Y1", levelM: 5.5, wall: "right", adopt: "Low voltage room" }).expect(201)).body; expect(room.count).toBe(2);
    const e = (await v.get("/equipment/UT-MDP")).body; expect(e).toMatchObject({ room: { name: "LV room" }, wall: null, position: null, location: { room: "LVR" } }); expect(e.provenance.roomId.note).toContain("Low voltage room");
    for (const i of before) await admin.patch(`/equipment/${i._id}`).send({ revision: i.revision + 1, reason: "cleanup", roomId: null }).expect(200); await admin.delete(`/rooms/${room._id}`).send({ revision: 0, reason: "cleanup" }).expect(204); expect((await v.get("/equipment/UT-MDP")).body).toMatchObject({ room: null, stated: { place: "Low voltage room" } });
  });
  it("zone A1 has every level in both furnace buildings", async () => {
    const admin = ctx.as("administrator"), base = { name: "Level check", zone: "A1", wall: "back" };
    for (const building of ["F10", "F20"]) for (const levelM of [9, 5.5, 0]) { const r = await admin.post("/rooms").send({ ...base, building, levelM }); expect(r.status, `${building} ${levelM}`).toBe(201); await admin.delete(`/rooms/${r.body._id}`).send({ revision: 0, reason: "cleanup" }).expect(204); }
    expect((await admin.post("/rooms").send({ ...base, building: "F10", levelM: -3.7 })).status).toBe(400);
  });
  it("a room can stand in the middle of its zone", async () => {
    const admin = ctx.as("administrator"), base = { name: "UPS room", building: "F10", zone: "A2-2", levelM: 5.5, wall: "corridor_center" }, room = (await admin.post("/rooms").send(base).expect(201)).body;
    expect((await admin.patch(`/rooms/${room._id}`).send({ ...base, wall: "middle", revision: 0, reason: "seen" }).expect(200)).body).toMatchObject({ wall: "middle", zone: "A2-2", revision: 1 });
    expect((await admin.post("/equipment").send({ equipmentId: "BHD-1", category: "DP", roomId: room._id, wall: "behind" })).status).toBe(400); expect((await ctx.as("viewer").post("/rooms").send({ ...base, name: "Small", wall: "behind" })).status).toBe(403);
    const small = (await admin.post("/rooms").send({ ...base, name: "Small", zone: "A1", levelM: 0, wall: "behind" }).expect(201)).body; expect(small.wall).toBe("behind"); await admin.delete(`/rooms/${small._id}`).send({ revision: 0, reason: "cleanup" }).expect(204);
    expect((await admin.patch(`/rooms/${room._id}`).send({ ...base, wall: "center", revision: 1, reason: "seen" })).status).toBe(400); await admin.delete(`/rooms/${room._id}`).send({ revision: 1, reason: "cleanup" }).expect(204);
  });
  it("owner-confirmed supply links survive a rename", async () => {
    const admin = ctx.as("administrator"), made = (await admin.post("/equipment").send({ equipmentId: "TR WAREHOUSE", category: "Transformer" }).expect(201)).body;
    const r = (await admin.patch(`/equipment/${made._id}`).send({ revision: 0, reason: "x", equipmentId: "TR-AWH" }).expect(200)).body; expect(r.aliases).toEqual(["TR WAREHOUSE"]); expect((await Equipment.findById(made._id).lean())!.aliasKeys).toEqual(["TR WAREHOUSE"]); await Equipment.deleteOne({ _id: made._id });
  });
  it("merging confirmed duplicates moves circuits and keeps the old name searchable", async () => {
    const eng = ctx.as("engineer");
    const made = (await eng.post("/equipment").send({ equipmentId: "BH-DP3", category: "DP" }).expect(201)).body;
    const keep = (await eng.get("/equipment/BH-DP.3")).body;
    expect(keep.possibleDuplicates[0].equipmentId).toBe("BH-DP3");
    await ctx.as("administrator").post(`/equipment/${keep._id}/merge`).send({ duplicateId: made._id, reason: "Same panel, two spellings" }).expect(200);
    expect((await eng.get("/equipment/BH-DP3")).body.equipmentId).toBe("BH-DP.3");
  });
  it("an import that people have built on cannot be silently reverted", async () => {
    expect((await ctx.as("administrator").post(`/imports/${bookId}/revert`).send({ reason: "x" })).body.error.code).toBe("records_in_use");
  });
  it("an administrator adds a circuit that is not in the workbook, a later workbook does not double it, and only such a circuit can be removed", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), url = "/equipment/BH-DP.3/circuits", body = { feederReference: "M1-F1", destinationText: "Dedusting fan DCU1", cableType: "OLFLEX 130 H", cableSize: "4G2,5", deviceType: "MOTOR_PROTECTION_SWITCH", rating: "2,2-3,2", reason: "Drawing, page 1" };
    const before = (await v.get(url)).body.total;
    for (const who of ["viewer", "electrician", "engineer"] as const) await ctx.as(who).post(url).send(body).expect(403);
    for (const bad of [{ destinationText: "" }, { destinationText: "x".repeat(201) }, { destinationText: "GEN1" }, { destinationText: "Incomer from TR-DP1.1" }, { destinationText: "BH-DP.3" }, { destinationText: { $ne: null } }, { reason: "" }, { deviceType: "TOASTER" }, { feederReference: "x".repeat(61) }, { sourceEquipmentId: "0".repeat(24) }]) await admin.post(url).send({ ...body, ...bad }).expect(400);
    await admin.post("/equipment/NOT-THERE/circuits").send(body).expect(404); expect((await v.get(url)).body.total).toBe(before);
    const made = (await admin.post(url).send(body).expect(201)).body;
    expect(made).toMatchObject({ source: { equipmentId: "BH-DP.3" }, feederReference: "M1-F1", kind: "load", sourceRecord: null, evidence: [], verificationStatus: "needs_review", cable: { cableType: "OLFLEX 130 H", rawSize: "4G2,5", conductorCount: 4, crossSectionMm2: 2.5, includesProtectiveConductor: true }, protection: { deviceType: "MOTOR_PROTECTION_SWITCH", ratedCurrentA: null, provenance: { ratedCurrentA: { raw: "2,2-3,2", status: "needs_review" } } }, provenance: { destinationText: { cell: null, note: "administrator: Drawing, page 1" } } });
    expect((await admin.post(url).send(body).expect(409)).body.error.code).toBe("feeder_in_use"); expect((await v.get(url)).body.total).toBe(before + 1);
    expect((await v.get("/search?q=DCU1")).body.circuits.map((c: any) => c._id)).toEqual([made._id]); expect((await v.get("/equipment/BH-DP.3/downstream")).body.loads.map((c: any) => c.destinationText)).toContain("Dedusting fan DCU1");
    expect(await AuditLog.findOne({ action: "circuit.create", entityId: made._id }).lean()).toMatchObject({ reason: "Drawing, page 1" });
    const linked = (await admin.post(url).send({ destinationText: "ut-dpg.3", reason: "Label" }).expect(201)).body; expect(linked).toMatchObject({ destination: { equipmentId: "UT-DPG.3" }, cable: null, protection: null, flags: ["no_feeder_reference"] });
    // The workbook catches up: its row is offered as a change to the same circuit. Circuits of the app do not count as missing from the file.
    const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 41: { A: "BH-DP.3", B: "M1-F1", C: "Dedusting fan DCU1", F: 9 } }), NAME); expect(job.summary.counts.create ?? 0).toBe(0); expect(job.summary.counts.conflict).toBeGreaterThan(0); const plain = await importFile(ctx, await workbook(BASE_ROWS), NAME); expect(plain.summary.missingFromFile).toBe(0);
    const gone = { revision: 0, reason: "Entered twice" }, row = (await v.get("/circuits?q=Pump room lighting")).body.items[0];
    await ctx.as("engineer").delete(`/circuits/${linked._id}`).send(gone).expect(403); await admin.delete(`/circuits/${linked._id}`).send({ ...gone, revision: 7 }).expect(409); await admin.delete(`/circuits/${linked._id}`).send({ revision: 0 }).expect(400);
    expect((await admin.delete(`/circuits/${row._id}`).send({ ...gone, revision: row.revision }).expect(409)).body.error.code).toBe("circuit_documented");
    await admin.post(`/circuits/${linked._id}/insulation-tests`).send({ testDate: "2026-01-02", resistanceMOhm: 5, resistanceOperator: ">", recordedResult: "OK" }); expect((await admin.delete(`/circuits/${linked._id}`).send(gone).expect(409)).body.error.code).toBe("circuit_in_use");
    await admin.delete(`/circuits/${made._id}`).send(gone).expect(204); await v.get(`/circuits/${made._id}`).expect(404); expect((await v.get(url)).body.total).toBe(before + 1); expect(await AuditLog.findOne({ action: "circuit.delete", entityId: made._id }).lean()).toMatchObject({ reason: "Entered twice" });
  });
  it("a circuit feeds a panel or an end load: a new panel is registered and linked, an end load is not", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), url = "/equipment/BH-MDP/circuits", add = async (b: object, status = 201) => (await admin.post(url).send({ reason: "Drawing", ...b }).expect(status)).body;
    const fan = await add({ destinationText: "Extract EF77", fedType: "fan" }); expect(fan).toMatchObject({ fedType: "fan", feeds: "load", destination: null });
    const panel = await add({ destinationText: "NEW-DP7", fedType: "panel" }); expect(panel).toMatchObject({ fedType: "panel", feeds: "panel", destination: { equipmentId: "NEW-DP7", category: "DP" } });
    expect((await v.get("/equipment/NEW-DP7")).body).toMatchObject({ location: null, verificationStatus: "needs_review", upstream: [{ source: { equipmentId: "BH-MDP" } }] }); expect(await AuditLog.findOne({ action: "equipment.create", entityId: panel.destination._id }).lean()).toMatchObject({ reason: "Drawing" });
    const again = await add({ destinationText: "new-dp7", fedType: "panel", feederReference: "Z2" }); expect(again.destination._id).toBe(panel.destination._id);
    await add({ destinationText: "X", fedType: "toaster" }, 400); await add({ destinationText: "P".repeat(130), fedType: "panel" }, 400); await add({ destinationText: "BH-MDP", fedType: "panel" }, 400);
    // The main breaker of the panel itself is no load.
    expect(await add({ feederReference: "+01.BA001", destinationText: "Main circuit-breaker, incomer", fedType: "other", deviceType: "ACB", rating: "1600" })).toMatchObject({ kind: "device", fedType: null, destination: null, protection: { ratedCurrentA: 1600 } });
    expect(await add({ destinationText: "Spare", fedType: "panel" })).toMatchObject({ kind: "spare", fedType: null, destination: null }); await v.get("/equipment/Spare").expect(404);
    expect((await v.get("/search?q=fan")).body.circuits.map((c: any) => c._id)).toContain(fan._id);
    // Until someone chooses, the name decides, and choosing does not touch the name.
    const named = async (t: string) => (await add({ destinationText: t })).feeds;
    for (const t of ["Stirrer Panel 3", "F10-X-PLC-2", "LIFT 7 PANEL F1-LP2", "AD-MDP"]) expect(await named(t), t).toBe("panel"); for (const t of ["TEMP HEAT UP BURNERS-1", "Panel room lighting", "Conveyor C1932", "UT-COMP7-6", "BOOSTING TRANSFORMER CORRIDOR LIGHTING", "FURNACE PS05 BUSBAR LIGHTING"]) expect(await named(t), t).toBe("load"); expect(await named("FH-10-1.1 Transformer")).toBe("transformer"); expect(await named("160A BUSBAR IN THE PANEL")).toBe("busbar");
    expect(await add({ destinationText: "Unit QT", fedType: "transformer" })).toMatchObject({ fedType: "transformer", feeds: "transformer", destination: null });
    const c = await add({ destinationText: "Mixer QX" }), put = async (b: object, status = 200) => (await admin.patch(`/circuits/${c._id}`).send({ revision: (await v.get(`/circuits/${c._id}`)).body.revision, reason: "Seen on site", ...b }).expect(status)).body;
    await ctx.as("engineer").patch(`/circuits/${c._id}`).send({ revision: 0, reason: "x", fedType: "panel" }).expect(403);
    expect(await put({ fedType: "motor" })).toMatchObject({ fedType: "motor", feeds: "load", destinationText: "Mixer QX" }); expect(await put({ fedType: "panel" })).toMatchObject({ destination: { equipmentId: "Mixer QX" }, feeds: "panel" });
    expect(await put({ destinationEquipmentId: null })).toMatchObject({ destination: null }); expect(await put({ destinationText: "Spare" })).toMatchObject({ kind: "spare", fedType: null }); await put({ fedType: "fan" }, 400);
  });
  it("a load that is not registered has a location in words, entered by an administrator, and only as long as it is the same load", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), row = { A: "PL-DP1", B: "F3", C: "Hopper HX1" }, load = async (r: object) => { const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 42: r }), NAME); if (job.summary.counts.conflict) await admin.post(`/imports/${job._id}/resolve`).send({ all: true, decision: "accept_new", reason: "New issue" }).expect(200); await admin.post(`/imports/${job._id}/commit`).expect(200); };
    await load(row);
    const id = (await v.get("/equipment/PL-DP1/circuits")).body.items[0]._id, get = async () => (await v.get(`/circuits/${id}`)).body, put = async (b: object, status = 200, who = admin) => (await who.patch(`/circuits/${id}`).send({ revision: (await get()).revision, reason: "Flow diagram", ...b }).expect(status)).body;
    expect((await get()).destinationPlace).toBeNull();
    for (const who of ["viewer", "electrician", "engineer"] as const) await put({ destinationPlace: "Batch house" }, 403, ctx.as(who));
    for (const bad of ["", "  ", "x".repeat(201), 5, { $ne: null }]) await put({ destinationPlace: bad }, 400);
    expect(await put({ destinationPlace: " Batch house, under silo QX11 " })).toMatchObject({ destinationPlace: "Batch house, under silo QX11", destinationText: "Hopper HX1", destination: null, provenance: { destinationPlace: { status: "verified", note: "administrator: Flow diagram" } } });
    expect(await AuditLog.findOne({ action: "circuit.update", entityId: id }).sort({ _id: -1 }).lean()).toMatchObject({ reason: "Flow diagram", changes: { destinationPlace: { before: null, after: "Batch house, under silo QX11" } } });
    expect((await v.get("/search?q=silo QX11")).body.circuits.map((c: any) => c._id)).toEqual([id]); expect((await v.get("/equipment/PL-DP1/circuits?q=QX11")).body.total).toBe(1);
    await load({ ...row, F: 12 }); expect(await get()).toMatchObject({ destinationPlace: "Batch house, under silo QX11", cable: { lengthM: 12 }, provenance: { destinationPlace: { note: "administrator: Flow diagram" } } });
    await load({ ...row, C: "Something else", F: 12 }); expect(await get()).toMatchObject({ destinationText: "Something else", destinationPlace: null });
    await put({ destinationPlace: "Gallery" }); expect(await put({ destinationText: "Spare" })).toMatchObject({ kind: "spare", destinationPlace: null }); await put({ destinationPlace: "Gallery" }, 400);
  });
  it("a deduster is equipment of its own, with its building and the motor circuit linked to it", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), body = { equipmentId: "DCX7561", name: "Dedusting unit", description: "On hopper HX1911 (chromite)", category: "Machine", voltage: null, location: { code: "CT1", description: "Cullet tower 1" } };
    for (const who of ["viewer", "electrician"] as const) await ctx.as(who).post("/equipment").send(body).expect(403);
    const made = (await admin.post("/equipment").send(body).expect(201)).body; expect(made).toMatchObject({ category: "Machine", locationVerified: false, location: { building: "CT1", buildingName: "Cullet tower 1", levelM: null } });
    const c = (await admin.post("/equipment/BH-MDP/circuits").send({ feederReference: "DCX7561-M1-F1", destinationText: "Dedusting unit fan DCX7561", fedType: "fan", reason: "Drawing" }).expect(201)).body;
    expect((await admin.patch(`/circuits/${c._id}`).send({ revision: c.revision, reason: "Drawing", destinationEquipmentId: made._id }).expect(200)).body).toMatchObject({ fedType: "fan", destinationText: "Dedusting unit fan DCX7561", destination: { equipmentId: "DCX7561", category: "Machine", description: "On hopper HX1911 (chromite)", location: { building: "CT1" } } });
    expect((await v.get("/search?q=hx1911")).body.equipment.map((e: any) => e.equipmentId)).toEqual(["DCX7561"]); expect((await v.get("/equipment?category=Machine&building=CT1")).body.total).toBe(1);
    expect((await v.get("/equipment/DCX7561")).body.upstream).toMatchObject([{ source: { equipmentId: "BH-MDP" } }]); expect((await v.get("/locations/map")).body.buildings.find((b: any) => b.code === "CT1")).toMatchObject({ name: "Cullet tower 1", levels: [] });
  });
  it("each feeder has its own voltage, entered by an administrator and never guessed", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), url = "/equipment/BH-MDP/circuits";
    const made = (await admin.post(url).send({ reason: "Drawing", destinationText: "Volt test", feederReference: "V400", voltage: "400" }).expect(201)).body; expect(made).toMatchObject({ voltage: "400 V", provenance: { voltage: { note: "administrator: Drawing", cell: null } } });
    expect((await admin.post(url).send({ reason: "Drawing", destinationText: "Volt test 2" }).expect(201)).body.voltage).toBeNull();
    const put = async (voltage: unknown, status = 200, who = admin) => (await who.patch(`/circuits/${made._id}`).send({ revision: (await v.get(`/circuits/${made._id}`)).body.revision, reason: "Site owner", voltage }).expect(status)).body;
    for (const ok of ["230 V", "24 V DC", "400/230 V", "15 kV", "0,4 kV"]) expect((await put(ok)).voltage).toBe(ok); for (const bad of ["high", "V", "<b>4</b>", "4".repeat(21), 400, { $gt: "" }]) await put(bad, 400);
    await put("230 V", 403, ctx.as("engineer")); await put("230 V", 403, v);
    expect((await v.get("/equipment/BH-MDP/downstream?depth=1")).body.loads.find((c: any) => c._id === made._id).voltage).toBe("0,4 kV"); expect(await AuditLog.findOne({ action: "circuit.update", entityId: made._id }).sort({ _id: -1 }).lean()).toMatchObject({ reason: "Site owner", changes: { voltage: { before: "15 kV", after: "0,4 kV" } } });
    expect((await put("")).voltage).toBeNull(); expect((await put(null)).voltage).toBeNull();
  });
  it("an administrator names the load of a circuit without a destination, search finds it, and a blank cell does not erase it", async () => {
    const admin = ctx.as("administrator"), v = ctx.as("viewer"), row = { A: "LD-DP1", B: "F9" }, load = async (r: object) => { const job = await importFile(ctx, await workbook({ ...BASE_ROWS, 40: r }), NAME); if (job.summary.counts.conflict) await admin.post(`/imports/${job._id}/resolve`).send({ all: true, decision: "accept_new", reason: "New issue" }).expect(200); await admin.post(`/imports/${job._id}/commit`).expect(200); return job; };
    await load(row);
    const list = async (q = "") => (await v.get(`/equipment/LD-DP1/circuits?q=${encodeURIComponent(q)}`)).body, id = (await list()).items[0]._id, get = async () => (await v.get(`/circuits/${id}`)).body;
    const put = async (destinationText: unknown, status = 200, who = admin) => (await who.patch(`/circuits/${id}`).send({ revision: (await get()).revision, reason: "Label in the panel", destinationText }).expect(status)).body;
    expect(await get()).toMatchObject({ destinationText: null, kind: "none", flags: expect.arrayContaining(["no_destination_recorded"]) });
    for (const who of ["viewer", "electrician", "engineer"] as const) await put("Conveyor C1932", 403, ctx.as(who));
    for (const bad of ["", "   ", "x".repeat(201), 5, { $ne: null }, "Incomer from TR-DP1.1", "Coupling X", "GEN1", "LD-DP1"]) await put(bad, 400);
    expect((await get()).destinationText).toBeNull();
    const done = await put("  Conveyor C1932 "); expect(done).toMatchObject({ destinationText: "Conveyor C1932", kind: "load", destination: null, verificationStatus: "needs_review", provenance: { destinationText: { raw: null, cell: null, status: "verified", note: "administrator: Label in the panel" } } });
    expect(done.flags).not.toContain("no_destination_recorded"); expect(done.evidence[0].cells.some((x: any) => x.field === "description")).toBe(false);
    await admin.patch(`/circuits/${id}`).send({ revision: 0, reason: "Old page", destinationText: "Lighting" }).expect(409);
    for (const q of ["conveyor", "C1932"]) { expect((await v.get(`/search?q=${q}`)).body.circuits.map((c: any) => c._id)).toContain(id); expect((await list(q)).total).toBe(1); }
    expect((await v.get("/equipment/LD-DP1/downstream")).body.loads.map((c: any) => c.destinationText)).toEqual(["Conveyor C1932"]);
    await load({ ...row, F: 33 }); expect(await get()).toMatchObject({ destinationText: "Conveyor C1932", kind: "load", cable: { lengthM: 33 } }); expect((await get()).flags).not.toContain("no_destination_recorded");
    // The exact identifier of registered equipment links, and the link goes with the text.
    expect(await put("ut-dpg.3")).toMatchObject({ destination: { equipmentId: "UT-DPG.3" } }); expect(await put("Lighting")).toMatchObject({ destination: null, destinationText: "Lighting" });
    expect(await put(null)).toMatchObject({ destinationText: null, kind: "none", flags: expect.arrayContaining(["no_destination_recorded"]) });
    // A later workbook that names the load wins, and those words can be corrected. They stay on record, and the same words in a later file do not undo the correction.
    await put("Lighting"); await load({ ...row, F: 33, C: "Oven" }); expect(await get()).toMatchObject({ destinationText: "Oven", kind: "load" }); 
    await put(null, 400); for (const who of ["viewer", "engineer"] as const) await put("Oven 2", 403, ctx.as(who));
    expect(await put("Oven 2")).toMatchObject({ destinationText: "Oven 2", provenance: { destinationText: { raw: "Oven", cell: "C40", status: "verified" } } }); expect((await v.get("/search?q=oven 2")).body.circuits.map((c: any) => c._id)).toContain(id);
    await load({ ...row, F: 34, C: "Oven" }); expect(await get()).toMatchObject({ destinationText: "Oven 2", kind: "load", cable: { lengthM: 34 }, provenance: { destinationText: { raw: "Oven" } } });
    expect(await put("Spare")).toMatchObject({ kind: "spare" }); expect(await put("Oven 3")).toMatchObject({ kind: "load", provenance: { destinationText: { raw: "Oven" } } });
    await load({ ...row, F: 34, C: "Dryer" }); expect((await get()).destinationText).toBe("Dryer");
    const coupling = (await v.get("/circuits?q=Coupling")).body.items[0]; expect((await admin.patch(`/circuits/${coupling._id}`).send({ revision: coupling.revision, reason: "Mistake", destinationText: "Lighting" }).expect(409)).body.error.code).toBe("not_a_load");
  });
});
