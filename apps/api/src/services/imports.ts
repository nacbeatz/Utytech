import mongoose, { type ClientSession, type Model, Types } from "mongoose";
import type { FeederMapping } from "@utilitytech/shared/types";
import { Cable, Circuit, Connection, Document, Equipment, FaultReport, ImportJob, ImportRow, InsulationTest, Location, MaintenanceRecord, ProtectionDevice, SourceRecord, t } from "../models/index.ts";
import { HttpError, notFound } from "../middleware/errors.ts";
import { detectLayout, openWorkbook, readFeederRows, readPanelRegister, sha256, workbookComments } from "../importers/readers.ts";
import { feederFacts, registerFacts, type StagedRow } from "../importers/facts.ts";
import { categoryFromId, clean, idKey, looseKey } from "../importers/normalize.ts";
import { requireKind, type FileStore } from "./files.ts";
import { audit, type Actor } from "./audit.ts";
import { logger } from "./logger.ts";

const newId = () => new Types.ObjectId();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function uploadImport(store: FileStore, file: { buffer: Buffer; name: string }, actor: Actor) {
  const { kind } = requireKind(file.buffer, ["xlsx", "pdf"]);
  let job: Record<string, unknown>;
  if (kind === "xlsx") {
    const wb = await openWorkbook(file.buffer);
    const sheets = wb.worksheets.map((ws) => ({ ws, layout: detectLayout(ws) }));
    const hit = sheets.find((s) => s.layout) ?? sheets[0];
    if (!hit) throw new HttpError(422, "empty_workbook", "The workbook has no worksheets");
    job = {
      kind: "feeder-workbook", worksheets: sheets.map((s) => ({ name: s.ws.name, rows: s.ws.actualRowCount, supported: !!s.layout })),
      worksheet: hit.ws.name, firstDataRow: hit.layout?.firstDataRow ?? 2, mapping: hit.layout?.mapping ?? {}, headers: hit.layout?.headers ?? {}, comments: workbookComments(wb),
    };
  } else {
    const rows = await readPanelRegister(file.buffer);
    if (!rows?.length) throw new HttpError(422, "unsupported_layout", "This PDF is not a panel register. Store it as a document instead.");
    job = { kind: "panel-register", worksheets: [{ name: "Panel checklist", rows: rows.length, supported: true }], worksheet: "Panel checklist" };
  }
  const storedName = await store.save(file.buffer, kind);
  const doc = await ImportJob.create({ ...job, originalName: file.name, storedName, sha256: sha256(file.buffer), uploadedBy: actor.id, uploadedByName: actor.name });
  await audit(actor, { action: "import.upload", entity: "importJob", entityId: doc._id, changes: { file: file.name, sha256: doc.sha256 } });
  return getJob(String(doc._id));
}

export async function getJob(id: string) {
  const job = await ImportJob.findById(id).lean();
  if (!job) throw notFound("Import");
  return job;
}
const lastSequence = async () => (await ImportJob.findOne({ commitSequence: t({ $ne: null }) }).sort({ commitSequence: -1 }).select("commitSequence").lean())?.commitSequence ?? 0;

async function stage(store: FileStore, job: any): Promise<StagedRow[]> {
  const buf = await store.read(job.storedName);
  if (sha256(buf) !== job.sha256) throw new HttpError(409, "file_changed", "The stored file no longer matches its checksum");
  if (job.kind === "panel-register") return registerFacts((await readPanelRegister(buf))!);
  const wb = await openWorkbook(buf);
  const ws = wb.getWorksheet(job.worksheet);
  if (!ws) throw new HttpError(400, "unknown_worksheet", "That worksheet is not in the workbook");
  return feederFacts(readFeederRows(ws, job.mapping, job.firstDataRow, job.headers));
}

export async function validateImport(store: FileStore, id: string, input: { worksheet?: string; firstDataRow?: number; mapping?: FeederMapping }, actor: Actor) {
  const job = await ImportJob.findById(id).select("+storedName").lean();
  if (!job) throw notFound("Import");
  if (!["uploaded", "validated"].includes(job.status)) throw new HttpError(409, "import_closed", "This import can no longer be changed");
  const config = { worksheet: input.worksheet ?? job.worksheet, firstDataRow: input.firstDataRow ?? job.firstDataRow, mapping: input.mapping ?? job.mapping };
  const map = config.mapping as FeederMapping;
  if (job.kind === "feeder-workbook") {
    if (!map.panel || !map.feeder || !map.description) throw new HttpError(422, "mapping_incomplete", "Map at least the panel, feeder and destination columns");
    const cols = Object.values(map); if (new Set(cols).size !== cols.length) throw new HttpError(422, "mapping_duplicate", "A column can only be mapped once");
  }
  const baseline = await lastSequence();
  const rows = await stage(store, { ...job, ...config });
  const isCircuit = job.kind === "feeder-workbook";

  // Compare against the current (not superseded) source record of each key.
  const currentSources = new Map((await SourceRecord.find({ supersededById: null, recordKey: t({ $in: rows.flatMap((r) => r.recordKey ?? []) }) }).lean()).map((s) => [s.recordKey!, s]));
  const targets = new Map<string, any>();
  if (isCircuit) {
    // A number an administrator added to a row without one: when the workbook catches up, it is the same circuit.
    const added = new Map<string, string>();
    for (const c of await Circuit.find({}).select("recordKey revision feederReference sourceRecordIds").lean()) {
      targets.set(c.recordKey, c);
      const [panel, blank] = c.recordKey.split("|"); if (blank === "" && c.feederReference) added.set(`${panel}|${idKey(String(c.feederReference))}#1`, c.recordKey);
    }
    const inFile = new Set(rows.map((r) => r.recordKey));
    for (const r of rows) { const own = r.recordKey && !targets.has(r.recordKey) ? added.get(r.recordKey) : undefined; if (own && !inFile.has(own)) r.recordKey = own; }
    for (const s of await SourceRecord.find({ supersededById: null, recordKey: t({ $in: [...added.values()] }) }).lean()) currentSources.set(s.recordKey!, s);
  }
  const equipment = new Map<string, any>();
  if (!isCircuit) for (const e of await Equipment.find({}).lean()) for (const k of [e.key, ...e.aliasKeys]) equipment.set(k, e);

  const docs = rows.map((r, seq) => {
    let action = "create", diff: object[] = [], targetId = null, targetRevision = null;
    const src = r.recordKey ? currentSources.get(r.recordKey) : undefined;
    if (r.skip) action = "skip";
    else if (src) {
      if (src.contentHash === r.contentHash) action = "unchanged";
      else {
        action = "conflict";
        const before = new Map(src.cells.filter((c) => c.field).map((c) => [c.field!, c])), after = new Map(r.cells.filter((c) => c.field).map((c) => [c.field!, c]));
        diff = [...new Set([...before.keys(), ...after.keys()])].filter((f) => !same(before.get(f)?.raw, after.get(f)?.raw)).map((f) => ({ field: f, before: before.get(f)?.raw ?? null, after: after.get(f)?.raw ?? null, cell: after.get(f)?.cell ?? null }));
      }
    }
    const target = isCircuit ? targets.get(r.recordKey ?? "") : equipment.get(r.facts.key);
    if (target) { targetId = target._id; targetRevision = target.revision; if (action === "create") action = isCircuit ? "conflict" : "update"; }
    return { importJobId: job._id, seq, worksheet: r.worksheet, row: r.row, recordKey: r.recordKey, contentHash: r.contentHash, cells: r.cells, facts: r.facts, flags: r.flags, action, diff, targetId, targetRevision };
  });
  const counts: Record<string, number> = {}, flags: Record<string, number> = {};
  for (const d of docs) { counts[d.action] = (counts[d.action] ?? 0) + 1; for (const f of d.flags) flags[f] = (flags[f] ?? 0) + 1; }
  // Rows present in an earlier version of this workbook but absent now are reported; nothing is deleted.
  let missingFromFile = 0;
  if (isCircuit) {
    const panels = new Set(rows.map((r) => idKey(r.facts.panel ?? ""))), keys = new Set(rows.map((r) => r.recordKey));
    missingFromFile = [...targets].filter(([, c]) => c.sourceRecordIds?.length).map(([k]) => k).filter((k) => !keys.has(k) && panels.has(String(k).slice(8).split("|")[0]!)).length;
  }
  await ImportRow.deleteMany({ importJobId: job._id });
  await ImportRow.insertMany(docs, { lean: true });
  const updated = await ImportJob.findOneAndUpdate({ _id: job._id, status: t({ $in: ["uploaded", "validated"] }) }, { ...config, status: "validated", baseline, summary: { total: docs.length, counts, flags, missingFromFile } }, { returnDocument: "after" }).lean();
  if (!updated) throw new HttpError(409, "import_closed", "This import can no longer be changed");
  await audit(actor, { action: "import.validate", entity: "importJob", entityId: job._id, changes: { counts } });
  return updated;
}

export async function resolveConflicts(id: string, input: { rowIds?: string[]; all?: true; decision: string; reason: string }, actor: Actor) {
  const job = await getJob(id);
  if (job.status !== "validated") throw new HttpError(409, "import_closed", "Only a validated import can be reviewed");
  const res = await ImportRow.updateMany({ importJobId: job._id, action: "conflict", ...(input.all ? {} : { _id: t({ $in: input.rowIds! }) }) }, { decision: input.decision, decisionReason: input.reason, decidedByName: actor.name });
  await audit(actor, { action: "import.resolve", entity: "importJob", entityId: id, reason: input.reason, changes: { decision: input.decision, rows: res.modifiedCount } });
  return { resolved: res.modifiedCount };
}

/** Links circuits to equipment only when the recorded destination *is* a known identifier or confirmed alias. */
export async function linkExactDestinations(jobId: Types.ObjectId | null, session?: ClientSession) {
  const ids = new Map<string, Types.ObjectId>();
  for (const e of await Equipment.find({ mergedIntoId: null }).select("key aliasKeys").session(session ?? null).lean()) for (const k of [e.key, ...e.aliasKeys]) ids.set(k, e._id);
  const open = await Circuit.find({ destinationEquipmentId: null, kind: "load", destinationText: t({ $ne: null }), "provenance.destinationEquipmentId": null }).select("destinationText sourceEquipmentId").session(session ?? null).lean();
  const links = open.flatMap((c) => { const d = ids.get(idKey(String(c.destinationText))); return d && !d.equals(c.sourceEquipmentId) ? [{ c, d }] : []; });
  if (!links.length) return 0;
  await Circuit.bulkWrite(links.map(({ c, d }) => ({ updateOne: { filter: { _id: c._id }, update: { $set: { destinationEquipmentId: d } } } })), { session });
  await Connection.insertMany(links.map(({ c, d }) => ({ circuitId: c._id, sourceEquipmentId: c.sourceEquipmentId, destinationEquipmentId: d, basis: "exact_identifier", linkedByImportId: jobId })), { session });
  return links.length;
}

const withSource = (prov: Record<string, any> | undefined, sourceRecordId: Types.ObjectId) => Object.fromEntries(Object.entries(prov ?? {}).map(([k, v]) => [k, { ...v, sourceRecordId }]));

export async function commitImport(id: string, actor: Actor) {
  const job = await ImportJob.findOneAndUpdate({ _id: id, status: "validated" }, { status: "committing" }, { returnDocument: "after" }).lean();
  if (!job) { await getJob(id); throw new HttpError(409, "not_validated", "Validate this import before committing it"); }
  const session = await mongoose.startSession();
  try {
    if ((await lastSequence()) !== job.baseline) throw new HttpError(409, "stale_validation", "Another import was committed since this one was validated. Validate it again.");
    const pending = await ImportRow.countDocuments({ importJobId: job._id, action: "conflict", decision: null });
    if (pending) throw new HttpError(409, "unresolved_conflicts", `${pending} conflicting rows still need a decision`);
    const result = await session.withTransaction(async () => {
      const rows = await ImportRow.find({ importJobId: job._id, $or: [{ action: t({ $in: ["create", "update"] }) }, { action: "conflict", decision: "accept_new" }] }).sort({ seq: 1 }).session(session).lean();
      const applied = job.kind === "feeder-workbook" ? await commitCircuits(job, rows, session) : await commitRegister(job, rows, session);
      const linked = await linkExactDestinations(job._id, session);
      const summary = { ...job.summary, applied: { ...applied, linked } };
      await ImportJob.updateOne({ _id: job._id }, { status: "committed", committedAt: new Date(), committedByName: actor.name, commitSequence: Number(job.baseline) + 1, summary }, { session });
      await audit(actor, { action: "import.commit", entity: "importJob", entityId: job._id, changes: summary.applied }, session);
      return summary;
    });
    logger.info({ importId: id, applied: (result as any)?.applied }, "import committed");
    return getJob(id);
  } catch (err) {
    await ImportJob.updateOne({ _id: job._id, status: "committing" }, { status: "validated" });
    throw err;
  } finally { await session.endSession(); }
}

type Bag = Map<Model<any>, any[]>;
const push = (bag: Bag, m: Model<any>, doc: any) => { const l = bag.get(m); if (l) l.push(doc); else bag.set(m, [doc]); };
const flush = async (bag: Bag, session: ClientSession) => { for (const [m, docs] of bag) await m.insertMany(docs, { session }); };

function sourceDoc(job: any, r: any, version: number) {
  return { _id: newId(), importJobId: job._id, workbook: job.originalName, fileSha256: job.sha256, worksheet: r.worksheet, row: r.row, recordKey: r.recordKey, contentHash: r.contentHash, version, cells: r.cells };
}
async function nextVersions(rows: any[], session: ClientSession) {
  return new Map((await SourceRecord.find({ supersededById: null, recordKey: t({ $in: rows.map((r) => r.recordKey) }) }).select("recordKey version").session(session).lean()).map((s) => [s.recordKey!, s]));
}
async function snapshot(m: Model<any>, docs: any[]) { return docs.filter(Boolean).map((doc) => ({ model: m.modelName, doc })); }

async function commitCircuits(job: any, rows: any[], session: ClientSession) {
  const bag: Bag = new Map(), previous = await nextVersions(rows, session);
  const equipment = new Map<string, Types.ObjectId>();
  for (const e of await Equipment.find({ mergedIntoId: null }).select("key aliasKeys").session(session).lean()) for (const k of [e.key, ...e.aliasKeys]) equipment.set(k, e._id);
  let newEquipment = 0, updated = 0;
  for (const r of rows) {
    const old = previous.get(r.recordKey), src = sourceDoc(job, r, (old?.version ?? 0) + 1);
    push(bag, SourceRecord, src);
    if (old) await SourceRecord.updateOne({ _id: old._id }, { supersededById: src._id }, { session });
    const f = r.facts, key = idKey(f.panel);
    let sourceEquipmentId = equipment.get(key);
    if (!sourceEquipmentId) {
      sourceEquipmentId = newId(); equipment.set(key, sourceEquipmentId); newEquipment++;
      push(bag, Equipment, { _id: sourceEquipmentId, equipmentId: f.panel, key, looseKey: looseKey(f.panel), category: categoryFromId(f.panel), sourceRecordIds: [src._id], createdByImportId: job._id,
        provenance: { category: { raw: f.panel, cell: null, sourceRecordId: src._id, status: "needs_review", note: "Inferred from the identifier" } } });
    }
    const cables = f.cable && { ...f.cable, provenance: withSource(f.cable.provenance, src._id) };
    const protection = f.protection && { ...f.protection, provenance: withSource(f.protection.provenance, src._id) };
    const test = f.test && { ...f.test, sourceRecordId: src._id, provenance: withSource(f.test.provenance, src._id), createdByImportId: job._id };
    const circuit = { ...f.circuit, provenance: withSource(f.circuit.provenance, src._id), flags: r.flags, sheetOrder: r.row };

    if (r.action !== "conflict") {
      const _id = newId(), cableId = cables ? newId() : null, protectionDeviceId = protection ? newId() : null;
      push(bag, Circuit, { ...circuit, _id, recordKey: r.recordKey, sourceEquipmentId, cableId, protectionDeviceId, sourceRecordIds: [src._id], createdByImportId: job._id });
      if (cables) push(bag, Cable, { ...cables, _id: cableId, circuitId: _id, createdByImportId: job._id });
      if (protection) push(bag, ProtectionDevice, { ...protection, _id: protectionDeviceId, circuitId: _id, createdByImportId: job._id });
      if (test) push(bag, InsulationTest, { ...test, circuitId: _id });
      continue;
    }
    // Accepted conflict: keep the full previous state so the import can be reversed.
    const before = await Circuit.findOne({ recordKey: r.recordKey }).session(session).lean();
    if (!before || before.revision !== r.targetRevision) throw new HttpError(409, "record_changed", `Row ${r.row} changed since validation. Validate the import again.`);
    const cableBefore: any = before.cableId ? await Cable.findById(before.cableId).session(session).lean() : null;
    const protBefore: any = before.protectionDeviceId ? await ProtectionDevice.findById(before.protectionDeviceId).session(session).lean() : null;
    // A blank cell in the file is not evidence against a number or a load that a person entered. Neither are the same words that a person already corrected.
    const entered = (before.provenance as any)?.feederReference, named = (before.provenance as any)?.destinationText;
    if (!circuit.feederReference && before.feederReference && entered?.status === "verified") Object.assign(circuit, { feederReference: before.feederReference, feederTokens: before.feederTokens, flags: circuit.flags.filter((x: string) => x !== "no_feeder_reference"), provenance: { ...circuit.provenance, feederReference: entered } });
    if (before.destinationText && named?.status === "verified" && (!circuit.destinationText || circuit.destinationText === clean(named.raw))) Object.assign(circuit, { destinationText: before.destinationText, kind: before.kind, flags: circuit.flags.filter((x: string) => x !== "no_destination_recorded" && x !== "marked_cancelled"), provenance: { ...circuit.provenance, destinationText: named } });
    const link = await Connection.findOne({ circuitId: before._id }).session(session).lean();
    const undo = [...await snapshot(Circuit, [before]), ...await snapshot(Cable, [cableBefore]), ...await snapshot(ProtectionDevice, [protBefore])];
    const relink = before.destinationText !== circuit.destinationText;
    if (relink && link) { undo.push(...await snapshot(Connection, [link])); await Connection.deleteOne({ _id: link._id }, { session }); }
    // The place of the load is not in the workbook. It stays as long as the row names the same load.
    const place = before.destinationPlace && !relink ? { destinationPlace: before.destinationPlace } : { destinationPlace: null };
    if (place.destinationPlace) circuit.provenance = { ...circuit.provenance, destinationPlace: (before.provenance as any)?.destinationPlace };
    const refs: any = {};
    for (const [model, field, next, prev] of [[Cable, "cableId", cables, cableBefore], [ProtectionDevice, "protectionDeviceId", protection, protBefore]] as [Model<any>, string, any, any][]) {
      if (next && prev) await model.replaceOne({ _id: prev._id }, { ...next, circuitId: before._id, createdByImportId: prev.createdByImportId, createdAt: prev.createdAt, revision: prev.revision + 1 }, { session });
      else if (next) { const nid = newId(); push(bag, model, { ...next, _id: nid, circuitId: before._id, createdByImportId: job._id }); refs[field] = nid; }
      else if (prev) refs[field] = null;
    }
    await Circuit.updateOne({ _id: before._id }, { $set: { ...circuit, ...place, ...refs, verificationStatus: "needs_review", sourceRecordIds: [...before.sourceRecordIds, src._id], ...(relink ? { destinationEquipmentId: null, fedType: null } : {}) }, $inc: { revision: 1 } }, { session });
    // A new measurement is added beside the old one; test history is never overwritten.
    if (test) {
      const known = await InsulationTest.findOne({ circuitId: before._id, testDate: test.testDate, rawResult: test.rawResult, rawValue: test.rawValue }).session(session).lean();
      if (!known) push(bag, InsulationTest, { ...test, circuitId: before._id });
    }
    await ImportRow.updateOne({ _id: r._id }, { undo }, { session });
    updated++;
  }
  await flush(bag, session);
  return { equipment: newEquipment, circuits: (bag.get(Circuit) ?? []).length, updated, cables: (bag.get(Cable) ?? []).length, protectionDevices: (bag.get(ProtectionDevice) ?? []).length, insulationTests: (bag.get(InsulationTest) ?? []).length };
}

async function commitRegister(job: any, rows: any[], session: ClientSession) {
  const bag: Bag = new Map(), previous = await nextVersions(rows, session);
  const locations = new Map((await Location.find({}).select("key").session(session).lean()).map((l) => [l.key, l._id]));
  const created = new Map<string, any>();
  let updated = 0;
  for (const r of rows) {
    const old = previous.get(r.recordKey), src = sourceDoc(job, r, (old?.version ?? 0) + 1);
    push(bag, SourceRecord, src);
    if (old) await SourceRecord.updateOne({ _id: old._id }, { supersededById: src._id }, { session });
    const { location, ...f } = r.facts;
    let locationId: Types.ObjectId | null = null;
    if (location) {
      locationId = locations.get(location.key) ?? null;
      if (!locationId) { locationId = newId(); locations.set(location.key, locationId); push(bag, Location, { ...location, _id: locationId, sourceRecordIds: [src._id], createdByImportId: job._id }); }
    }
    const provenance = withSource(f.provenance, src._id);
    if (r.targetId) {
      const before = await Equipment.findOne({ _id: r.targetId }).session(session).lean() as any;
      if (!before || before.revision !== r.targetRevision) throw new HttpError(409, "record_changed", `${f.equipmentId} changed since validation. Validate the import again.`);
      // First register row for a panel known from the workbook fills gaps only. An accepted conflict replaces.
      const replace = r.action === "conflict", set: any = {};
      for (const k of ["description", "documentedType", "ratedPowerKw", "voltage", "checklist"]) if (f[k] !== null && (replace || before[k] === null)) { set[k] = f[k]; if (provenance[k]) set[`provenance.${k}`] = provenance[k]; }
      if (f.documentedType && (replace || before.provenance?.category?.status !== "verified")) { set.category = f.category; set["provenance.category"] = provenance.category; }
      if (locationId && (replace || !before.locationId)) { set.locationId = locationId; set.locationVerified = false; if (String(before.locationId ?? "") !== String(locationId)) { set.wall = null; set.position = null; set.roomId = null; } if (provenance.locationId) set["provenance.locationId"] = provenance.locationId; }
      await Equipment.updateOne({ _id: before._id }, { $set: set, $addToSet: { sourceRecordIds: src._id, flags: { $each: r.flags } }, $inc: { revision: 1 } }, { session });
      await ImportRow.updateOne({ _id: r._id }, { undo: await snapshot(Equipment, [before]) }, { session });
      updated++;
    } else {
      // Two different things can share a printed name; keep both rather than merging them.
      const key = created.has(f.key) ? `${f.key} #${created.size}` : f.key;
      const doc = { ...f, key, _id: newId(), provenance, flags: r.flags, locationId, sourceRecordIds: [src._id], createdByImportId: job._id };
      created.set(key, doc); push(bag, Equipment, doc);
    }
  }
  await flush(bag, session);
  return { equipment: created.size, updated, locations: (bag.get(Location) ?? []).length };
}

/** Undo is last-in, first-out, and refuses to discard anything people have built on top of the import. */
export async function revertImport(id: string, reason: string, actor: Actor) {
  const job = await getJob(id);
  if (job.status !== "committed") throw new HttpError(409, "not_committed", "Only a committed import can be reverted");
  const later = await ImportJob.findOne({ status: "committed", commitSequence: t({ $gt: job.commitSequence! }) }).lean();
  if (later) throw new HttpError(409, "later_import", `Revert “${later.originalName}” first: it was committed after this one`);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const mine = { createdByImportId: job._id };
      const eq = (await Equipment.find(mine).select("_id revision").session(session).lean()), ci = (await Circuit.find(mine).select("_id revision").session(session).lean());
      const undoRows = await ImportRow.find({ importJobId: job._id, "undo.0": t({ $exists: true }) }).select("+undo").session(session).lean();
      const undo = undoRows.flatMap((r) => r.undo as unknown as { model: string; doc: any }[]);
      const inEq = t({ $in: eq.map((e) => e._id) }), inCi = t({ $in: ci.map((c) => c._id) });
      const edited = [...eq, ...ci].some((d) => d.revision > 0);
      const usedIn = { $or: [{ equipmentId: inEq }, { circuitId: inCi }] };
      let touched = edited
        || !!await FaultReport.exists(usedIn).session(session) || !!await MaintenanceRecord.exists(usedIn).session(session)
        || !!await Document.exists({ equipmentIds: inEq }).session(session) || !!await InsulationTest.exists({ circuitId: inCi, createdByImportId: null }).session(session)
        || !!await Circuit.exists({ createdByImportId: null, $or: [{ sourceEquipmentId: inEq }, { destinationEquipmentId: inEq }] }).session(session)
        || !!await Equipment.exists({ _id: inEq, "locationReports.0": t({ $exists: true }) }).session(session);
      for (const u of undo.filter((u) => u.model === "Equipment" || u.model === "Circuit")) {
        const now = await mongoose.model(u.model).findById(u.doc._id).select("revision").session(session).lean() as any;
        if (now?.revision !== u.doc.revision + 1) touched = true;
      }
      if (touched) throw new HttpError(409, "records_in_use", "Records from this import have since been edited or used in reports or documents, so it cannot be reverted automatically");

      await Circuit.updateMany({ _id: t({ $in: (await Connection.find({ linkedByImportId: job._id }).select("circuitId").session(session).lean()).map((c) => c.circuitId) }) }, { destinationEquipmentId: null }, { session });
      await Connection.deleteMany({ linkedByImportId: job._id }, { session });
      for (const m of [InsulationTest, Cable, ProtectionDevice, Circuit, Equipment, Location] as Model<any>[]) await m.deleteMany(mine, { session });
      for (const u of undo) await mongoose.model(u.model).replaceOne({ _id: u.doc._id }, u.doc, { upsert: true, session, timestamps: false });
      const sources = (await SourceRecord.find({ importJobId: job._id }).select("_id").session(session).lean()).map((s) => s._id);
      await SourceRecord.updateMany({ supersededById: t({ $in: sources }) }, { supersededById: null }, { session });
      await SourceRecord.deleteMany({ importJobId: job._id }, { session });
      await ImportJob.updateOne({ _id: job._id }, { status: "reverted", revertedAt: new Date(), revertedByName: actor.name, revertReason: reason }, { session });
      await audit(actor, { action: "import.revert", entity: "importJob", entityId: id, reason }, session);
    });
  } finally { await session.endSession(); }
  return getJob(id);
}
