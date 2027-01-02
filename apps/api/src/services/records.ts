import mongoose, { Types, type ClientSession } from "mongoose";
import type { z } from "zod";
import { PASSES_ON } from "@utilitytech/shared/types";
import type { createRoomSchema, deleteRoomSchema, patchRoomSchema, createCircuitSchema, deleteCircuitSchema, createEquipmentSchema, createTestSchema, patchCircuitSchema, patchEquipmentSchema, patchLocationSchema, siteSchema, wallsSchema } from "@utilitytech/shared/schemas";
import { Cable, Circuit, Connection, Document, Equipment, FaultReport, InsulationTest, Location, MaintenanceRecord, ProtectionDevice, Room, SiteSetting, SourceRecord, t } from "../models/index.ts";
import { HttpError, notFound } from "../middleware/errors.ts";
import { feederTokens, idKey, looseKey, SUPPLY_SOURCE, INCOMER_ROW, classifyDescription, categoryFromId, feedsByName, nothingToRegister, parseCable, parseProtection, STANDBY_INLET, STANDBY_PANEL, LOCATION_CONVENTION, placeOf, placeText, ratingsOf, SITE_GRID, SITE_HEADING, OWNER_LINKS, transformerNote, supplyMark, parseLocationCode } from "../importers/normalize.ts";
import { audit, type Actor } from "./audit.ts";

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const like = (s: string) => t({ $regex: escapeRegex(s), $options: "i" }) as any;
const live = { mergedIntoId: null };
/** What a list needs to say where something stands, with the room as text. */
const PLACE = "code building buildingName zone levelM room roomName description", withPlace = (l: any, room?: any) => l ? { ...l, place: room?.name ?? placeOf(l).place } : null;
const squareOf = (l: any) => { const p = placeOf(l); return [p.building, p.zone, p.levelM].join("|"); };
/** Locations in which every word occurs somewhere: "bottero hallway", "stairs PF27", "F10 ups". */
const findLocations = (q: string) => Location.find({ $and: q.split(/\s+/).filter(Boolean).slice(0, 12).map((w) => ({ $or: ["code", "building", "buildingName", "room", "roomName", "description"].map((f) => ({ [f]: like(w) })) })) } as any).limit(500).lean();
const findRooms = (q: string) => Room.find({ $and: q.split(/\s+/).filter(Boolean).slice(0, 12).map((w) => ({ $or: ["name", "building", "buildingName"].map((f) => ({ [f]: like(w) })) })) } as any).limit(200).lean();
/** List rows with their location, naming the room someone put them in. */
async function placed(rows: any[]) {
  const ids = rows.map((e) => e.roomId).filter(Boolean), rooms = new Map((ids.length ? await Room.find({ _id: t({ $in: ids }) as any }).select("name").lean() : []).map((r) => [String(r._id), r]));
  return rows.map(({ locationId, ...e }) => ({ ...e, location: withPlace(locationId, rooms.get(String(e.roomId))) }));
}
/** What a circuit feeds: as someone chose it, otherwise as its name says. */
const feedsOf = (c: { fedType?: string | null; destinationText?: string | null }) => c.fedType ? PASSES_ON.find((x) => x === c.fedType) ?? "load" : feedsByName(c.destinationText ?? null);
/** Rows of a panel that are shown as its supply although the workbook gives no direction. */
const assumedSupply = { kind: "load", destinationEquipmentId: null, destinationText: SUPPLY_SOURCE };
const suppliesOf = (id: Types.ObjectId): any => ({ sourceEquipmentId: id, ...assumedSupply });
const incomerRow = { kind: "incomer", destinationEquipmentId: null, destinationText: INCOMER_ROW };
export const outgoingOf = (id: Types.ObjectId): any => ({ sourceEquipmentId: id, $nor: [assumedSupply, incomerRow] });
/** Supply rows whose transformer or generator is on record. Both files must agree: the same serial number, and the register says it feeds this panel. Otherwise the site owner confirmed it. Read from the records, never stored. */
async function supplyLinks() {
  const [rows, registered] = await Promise.all([Circuit.find(assumedSupply as any).select("sourceEquipmentId destinationText").lean(), Equipment.find({ ...live, $or: [{ description: t({ $regex: "\\bfeeds\\b", $options: "i" }) }, { key: t({ $in: OWNER_LINKS.map((o) => o.equipment) }) }, { aliasKeys: t({ $in: OWNER_LINKS.map((o) => o.equipment) }) }] } as any).select("key aliasKeys description").lean()]);
  const notes = registered.flatMap((e) => {
    const note = transformerNote(e.description as string | null), owner = OWNER_LINKS.find((o) => o.equipment === e.key || e.aliasKeys.includes(o.equipment));
    return note ? [{ id: e._id, ...note, basis: "register" }] : owner ? [{ id: e._id, serial: owner.mark, feeds: [owner.panel], basis: "site_owner" }] : [];
  }), found = rows.map((c) => ({ c, serial: supplyMark(c.destinationText as string) })).filter((r) => r.serial);
  if (!notes.length || !found.length) return [];
  const panels = new Map((await Equipment.find({ _id: t({ $in: found.map((r) => r.c.sourceEquipmentId) }) as any }).select("key aliasKeys").lean()).map((e) => [String(e._id), [e.key, ...(e.aliasKeys ?? [])] as string[]]));
  return found.flatMap(({ c, serial }) => {
    const match = notes.filter((n) => n.serial === serial && n.feeds.some((f) => panels.get(String(c.sourceEquipmentId))?.includes(f)));
    return match.length === 1 ? [{ _id: c._id, circuitId: c._id, basis: match[0]!.basis, sourceEquipmentId: match[0]!.id as Types.ObjectId, destinationEquipmentId: c.sourceEquipmentId as Types.ObjectId }] : [];
  });
}
/** Outgoing circuits of one item, including the supply rows its panels keep for it when it is a transformer or generator. */
export async function outgoingScope(id: Types.ObjectId): Promise<any> {
  const fed = (await supplyLinks()).filter((l) => l.sourceEquipmentId.equals(id)).map((l) => l.circuitId);
  return fed.length ? { $and: [{ $or: [outgoingOf(id), { _id: t({ $in: fed }) }] }] } : outgoingOf(id);
}
const summaryFields = "equipmentId name description category locationId roomId locationVerified verificationStatus aliases flags revision";
/** Flags that mean the recorded test itself needs a human look. */
export const TEST_REVIEW_FLAGS = ["ambiguous_decimal", "unexpected_unit", "unparsed_test_value", "test_value_is_date", "invalid_test_date", "missing_test_date", "zero_test_value", "unparsed_test_result"];
export const testNeedsReview = (): any => ({ verificationStatus: t({ $ne: "verified" }), $or: [{ recordedResult: "NOK" }, { flags: t({ $in: TEST_REVIEW_FLAGS }) }] });

async function withTransaction<T>(fn: (s: ClientSession) => Promise<T>): Promise<T> {
  const s = await mongoose.startSession();
  try { return (await s.withTransaction(() => fn(s))) as T; } finally { await s.endSession(); }
}

/** Accepts the database id or the printed identifier / alias, so QR codes and typed URLs both work. */
export async function loadEquipment(ref: string) {
  const byId = /^[a-f0-9]{24}$/i.test(ref) ? await Equipment.findById(ref).lean() : null;
  const e = byId ?? await Equipment.findOne({ $or: [{ key: idKey(ref) }, { aliasKeys: idKey(ref) }] }).lean();
  if (!e) throw notFound("Equipment");
  if (e.mergedIntoId) return (await Equipment.findById(e.mergedIntoId).lean())!;
  return e;
}

export async function listEquipment(q: { q?: string; category?: string; building?: string; location?: string; page: number; limit: number }) {
  const filter: any = { ...live };
  if (q.category) filter.category = q.category;
  if (q.location === "missing") filter.locationId = null;
  if (q.location === "known") filter.locationId = t({ $ne: null });
  if (q.building) filter.locationId = t({ $in: (await Location.find({ building: q.building }).select("_id").lean()).map((l) => l._id) });
  if (q.q) filter.$or = [{ equipmentId: like(q.q) }, { aliases: like(q.q) }, { name: like(q.q) }, { description: like(q.q) }, { locationId: t({ $in: (await findLocations(q.q)).map((l) => l._id) }) }, { roomId: t({ $in: (await findRooms(q.q)).map((r) => r._id) }) }];
  const [items, total] = await Promise.all([Equipment.find(filter).select(summaryFields).sort({ key: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).populate("locationId", PLACE).lean(), Equipment.countDocuments(filter)]);
  return { items: await placed(items), total, page: q.page, limit: q.limit };
}

/** Every located item, sorted into building, zone and level for the overview. */
export async function locationMap() {
  const [list, missing, rooms] = await Promise.all([
    Equipment.find({ ...live, locationId: t({ $ne: null }) }).select("equipmentId description category locationId locationVerified wall position roomId revision").sort({ key: 1 }).limit(5000).populate("locationId", "building buildingName zone levelM room roomName description").lean(),
    Equipment.countDocuments({ ...live, locationId: null }), Room.find({}).select("name building buildingName zone levelM wall revision").sort({ building: 1, levelM: -1, zone: 1, name: 1 }).limit(2000).lean(),
  ]);
  const roomName = new Map(rooms.map((r) => [String(r._id), r.name]));
  const items = list.filter((e) => e.locationId).map(({ locationId, locationVerified, wall, position, roomId, ...e }: any) => { const at = placeOf(locationId); return { ...e, wall: wall ?? null, position: position ?? null, roomId: roomId ?? null, verified: locationVerified, ...at, place: roomName.get(String(roomId)) ?? at.place }; });
  const names = LOCATION_CONVENTION.buildings, used = new Set(items.map((i) => i.building)), sorted = <T,>(own: T[], found: (T | null)[], by: (a: T, b: T) => number) => [...new Set([...own, ...found.filter((v): v is T => v !== null)])].sort(by);
  const codes: (string | null)[] = [...Object.keys(SITE_GRID), ...Object.keys(names).filter((c) => !SITE_GRID[c] && used.has(c)), ...(used.has(null) ? [null] : [])];
  return { missing, items, rooms, buildings: codes.map((code) => { const own = items.filter((i) => i.building === code), g = code ? SITE_GRID[code] : undefined; return { code, name: code ? names[code] ?? code : "Other places", zones: sorted(g?.zones ?? [], [...own, ...rooms.filter((r) => r.building === code)].map((i) => i.zone as string | null), (a, b) => a.localeCompare(b)), levels: sorted(g?.levels ?? [], own.map((i) => i.levelM as number | null), (a, b) => b - a) }; }) };
}

export async function equipmentDetail(ref: string) {
  const e = await loadEquipment(ref);
  const [location, sources, possibleDuplicates, incoming, supplies, incomers, outgoing, counts, room] = await Promise.all([
    e.locationId ? Location.findById(e.locationId).lean() : null,
    SourceRecord.find({ _id: t({ $in: e.sourceRecordIds }) }).select("workbook worksheet row version").lean(),
    Equipment.find({ ...live, looseKey: e.looseKey, _id: t({ $ne: e._id }) }).select("equipmentId description").limit(5).lean(),
    circuits({ destinationEquipmentId: e._id }, { limit: 20 }), circuits(suppliesOf(e._id), { limit: 20 }), circuits({ sourceEquipmentId: e._id, ...incomerRow }, { limit: 20 }), outgoingScope(e._id).then((s) => Circuit.countDocuments(s)),
    Promise.all([FaultReport.countDocuments({ equipmentId: e._id, status: t({ $ne: "resolved" }) }), MaintenanceRecord.countDocuments({ equipmentId: e._id, status: "open" })]),
    e.roomId ? Room.findById(e.roomId).select("name wall").lean() : null,
  ]);
  // Said in the documents, but not in a field of its own.
  const at = location ? placeOf(location as any) : null, notes = location ? [] : (await SourceRecord.find({ _id: t({ $in: e.sourceRecordIds }), supersededById: null }).select("cells").lean()).map((s) => ["building", "place"].map((f) => placeText(s.cells.find((c) => c.field === f)?.raw as string | null)).filter(Boolean).join(": ")).filter(Boolean);
  const stated = { ...ratingsOf(e.description as string | null, e.category), place: at?.place ?? null, zone: at?.zone ?? null, roof: at?.roof ?? false, locationNote: notes.join("; ") || null };
  if (location && (room || at?.place)) location.uncertain = location.uncertain.filter((u) => u !== "Room not specified");
  return { ...e, stated, room, location, sources, possibleDuplicates, upstream: [...incoming, ...supplies, ...incomers], outgoingCount: outgoing, openFaults: counts[0], openMaintenance: counts[1] };
}

/** The single place that assembles a circuit with both ends, cable, protection, tests and source evidence. */
export async function circuits(filter: any, o: { limit?: number; skip?: number; sort?: any } = {}) {
  const list = await Circuit.find(filter).sort(o.sort ?? { sheetOrder: 1, _id: 1 }).skip(o.skip ?? 0).limit(o.limit ?? 500).lean();
  const linked = new Map((list.some((c) => c.kind === "load" && !c.destinationEquipmentId && SUPPLY_SOURCE.test(String(c.destinationText ?? ""))) ? await supplyLinks() : []).map((l) => [String(l.circuitId), l]));
  const ids = list.map((c) => c._id), inIds = t({ $in: ids }) as any;
  const [eq, cables, protections, tests, sources] = await Promise.all([
    Equipment.find({ _id: t({ $in: list.flatMap((c) => [c.sourceEquipmentId, c.destinationEquipmentId, linked.get(String(c._id))?.sourceEquipmentId].filter(Boolean)) }) as any }).select("equipmentId aliases category description locationId locationVerified roomId").populate("locationId", PLACE).lean().then(placed),
    Cable.find({ circuitId: inIds }).lean(), ProtectionDevice.find({ circuitId: inIds }).lean(),
    InsulationTest.find({ circuitId: inIds }).sort({ testDate: -1, createdAt: -1 }).lean(),
    SourceRecord.find({ _id: t({ $in: list.flatMap((c) => c.sourceRecordIds.at(-1) ?? []) }) as any }).select("workbook worksheet row version").lean(),
  ]);
  const by = (l: any[]) => new Map(l.map((d) => [String(d._id), d]));
  const e = by(eq), k = by(cables), p = by(protections), s = by(sources);
  const end = (id: any) => { const d = id && e.get(String(id)); return d ? { _id: d._id, equipmentId: d.equipmentId, category: d.category, description: d.description ?? null, location: d.location, locationVerified: d.locationVerified } : null; };
  return list.map((c) => ({
    ...c, feeds: feedsOf(c as any), standby: c.destinationEquipmentId ? [e.get(String(c.sourceEquipmentId))?.equipmentId ?? "", ...(e.get(String(c.sourceEquipmentId))?.aliases ?? [])].some((n) => STANDBY_PANEL.test(n)) : c.kind === "incomer" && STANDBY_INLET.test(String(c.destinationText ?? "")), documentedSupply: linked.has(String(c._id)), supplyBasis: linked.get(String(c._id))?.basis ?? null, assumedSupply: !linked.has(String(c._id)) && c.kind === "load" && !c.destinationEquipmentId && SUPPLY_SOURCE.test(String(c.destinationText ?? "")), incomerRow: c.kind === "incomer" && !c.destinationEquipmentId && INCOMER_ROW.test(String(c.destinationText ?? "")), source: end(linked.get(String(c._id))?.sourceEquipmentId ?? c.sourceEquipmentId), destination: end(linked.get(String(c._id))?.destinationEquipmentId ?? c.destinationEquipmentId), cable: k.get(String(c.cableId)) ?? null, protection: p.get(String(c.protectionDeviceId)) ?? null,
    latestTest: tests.find((x) => x.circuitId.equals(c._id)) ?? null, testCount: tests.filter((x) => x.circuitId.equals(c._id)).length, sourceRecord: s.get(String(c.sourceRecordIds.at(-1))) ?? null,
  }));
}

export async function listCircuits(q: { q?: string; flag?: string; test?: string; page: number; limit: number }, scope: any = {}) {
  const filter: any = { ...scope };
  if (q.flag) filter.flags = q.flag;
  if (q.test) filter._id = t({ $in: await InsulationTest.distinct("circuitId", q.test === "nok" ? { recordedResult: "NOK" } : testNeedsReview()) });
  if (q.q) filter.$or = [{ feederReference: like(q.q) }, { destinationText: like(q.q) }, { fedType: like(q.q) }, { destinationPlace: like(q.q) }];
  const [items, total] = await Promise.all([circuits(filter, { limit: q.limit, skip: (q.page - 1) * q.limit, sort: Object.keys(scope).length ? undefined : { _id: 1 } }), Circuit.countDocuments(filter)]);
  return { items, total, page: q.page, limit: q.limit };
}

export async function circuitDetail(id: string) {
  const [c] = await circuits({ _id: new Types.ObjectId(id) });
  if (!c) throw notFound("Circuit");
  const [tests, evidence] = await Promise.all([circuitTests(id), SourceRecord.find({ _id: t({ $in: c.sourceRecordIds }) }).sort({ version: -1 }).lean()]);
  return { ...c, tests, evidence };
}
export async function circuitTests(id: string) {
  if (!await Circuit.exists({ _id: id })) throw notFound("Circuit");
  const tests = await InsulationTest.find({ circuitId: id }).sort({ testDate: -1, createdAt: -1 }).lean();
  const src = new Map((await SourceRecord.find({ _id: t({ $in: tests.flatMap((x) => x.sourceRecordId ?? []) }) }).select("workbook worksheet row").lean()).map((s) => [String(s._id), s]));
  return tests.map((x) => ({ ...x, sourceRecord: src.get(String(x.sourceRecordId)) ?? null, historical: true }));
}

/** Walks connections breadth-first. Each edge *is* the circuit record, so both ends always agree. */
export async function graph(ref: string, direction: "upstream" | "downstream", depth: number) {
  const root = await loadEquipment(ref);
  const near = direction === "upstream" ? "destinationEquipmentId" : "sourceEquipmentId", far = direction === "upstream" ? "sourceEquipmentId" : "destinationEquipmentId";
  const supplied = await supplyLinks();
  const seen = new Set([String(root._id)]), levels = new Map<string, number>(), links: any[] = [];
  let frontier = [root._id], truncated = false;
  for (let d = 1; d <= depth && frontier.length && !truncated; d++) {
    const found: any[] = [...supplied.filter((l) => frontier.some((f) => f.equals(l[near]))), ...await Connection.find({ [near]: t({ $in: frontier }) }).limit(400).lean()];
    const next: Types.ObjectId[] = [];
    for (const l of found) {
      if (links.length >= 400) { truncated = true; break; }
      if (!links.some((x) => x._id.equals(l._id))) links.push(l);
      const id = String(l[far]);
      if (!seen.has(id)) { seen.add(id); levels.set(id, d); next.push(l[far]); }
    }
    frontier = next;
  }
  // Circuits of the selected panel whose other end is only a text in the workbook: supplies upstream, loads downstream. Spares and empty rows are counted, not drawn.
  const own = outgoingOf(root._id), scope = direction === "downstream" ? await outgoingScope(root._id) : own;
  const [loads, outgoingCount] = direction === "downstream" ? await Promise.all([circuits({ ...own, destinationEquipmentId: null, kind: "load" }, { limit: 400 }), Circuit.countDocuments(scope)]) : [(await circuits(suppliesOf(root._id), { limit: 20 })).filter((c) => !c.documentedSupply), 0];
  const [edges, nodes] = await Promise.all([circuits({ _id: t({ $in: links.map((l) => l.circuitId) }) }), Equipment.find({ _id: t({ $in: [...levels.keys()] }) }).select(summaryFields).lean()]);
  return { root: { _id: root._id, equipmentId: root.equipmentId, category: root.category }, direction, truncated, equipment: nodes.map((n) => ({ ...n, level: levels.get(String(n._id)) })), circuits: edges, loads, outgoingCount };
}

/** The rooms among these locations, and the rooms people made, with how much stands in them. */
async function roomsOf(found: any[], made: any[]) {
  const inside = new Map((await Equipment.aggregate([{ $match: { mergedIntoId: null, roomId: { $in: made.map((r) => r._id) } } }, { $group: { _id: "$roomId", n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n as number]));
  const counts = new Map((await Equipment.aggregate([{ $match: { mergedIntoId: null, roomId: null, locationId: { $in: found.map((l) => l._id) } } }, { $group: { _id: "$locationId", n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n as number])), rooms = new Map<string, any>();
  for (const l of found) {
    const p = placeOf(l), n = counts.get(String(l._id)) ?? 0; if (!p.place || !n) continue;
    const key = [p.building, p.zone, p.levelM, p.place].join("|"), r = rooms.get(key) ?? { ...p, buildingName: l.buildingName, count: 0 }; r.count += n; rooms.set(key, r);
  }
  for (const r of made) rooms.set(String(r._id), { building: r.building, buildingName: r.buildingName, zone: r.zone, levelM: r.levelM, room: null, place: r.name, roof: false, count: inside.get(String(r._id)) ?? 0 });
  return [...rooms.values()].sort((a, b) => b.count - a.count || a.place.localeCompare(b.place)).slice(0, 30);
}

export async function search(q: string, limit: number) {
  const key = idKey(q), rx = like(q);
  const [found, made] = await Promise.all([findLocations(q), findRooms(q)]), locIds = found.map((l) => l._id);
  const [exactEq, partialEq, exactC, partialC, cableIds] = await Promise.all([
    Equipment.find({ ...live, $or: [{ key }, { aliasKeys: key }] }).select(summaryFields).populate("locationId", PLACE).lean(),
    Equipment.find({ ...live, $or: [{ equipmentId: rx }, { aliases: rx }, { name: rx }, { description: rx }, { locationId: t({ $in: locIds }) }, { roomId: t({ $in: made.map((r) => r._id) }) }] }).select(summaryFields).populate("locationId", PLACE).limit(limit * 3).lean(),
    circuits({ feederTokens: key }, { limit }), circuits({ $or: [{ feederReference: rx }, { destinationText: rx }, { fedType: rx }, { destinationPlace: rx }] }, { limit: limit * 2 }),
    Cable.find({ searchKey: like(q) }).select("circuitId").limit(limit).lean(),
  ]);
  const byCable = cableIds.length ? await circuits({ _id: t({ $in: cableIds.map((c) => c.circuitId) }) }, { limit }) : [];
  // Rank: exact id (0), alias (1), id prefix (2), id contains (3), text or location (4).
  const eqRank = (e: any) => idKey(e.equipmentId) === key ? 0 : e.aliases.some((a: string) => idKey(a) === key) ? 1 : idKey(e.equipmentId).startsWith(key) ? 2 : idKey(e.equipmentId).includes(key) ? 3 : 4;
  const cRank = (c: any) => { const f = c.feederReference ? idKey(c.feederReference) : ""; return f === key ? 0 : c.feederTokens.includes(key) ? 1 : f.startsWith(key) ? 2 : f.includes(key) ? 3 : idKey(c.destinationText ?? "").includes(key) ? 4 : 5; };
  const merge = (lists: any[][], rank: (x: any) => number) => [...new Map(lists.flat().map((x) => [String(x._id), x])).values()].map((x) => ({ ...x, rank: rank(x), exact: rank(x) <= 1 })).sort((a, b) => a.rank - b.rank).slice(0, limit);
  return {
    query: q,
    equipment: await placed(merge([exactEq, partialEq], eqRank)),
    rooms: await roomsOf(found, made),
    circuits: merge([exactC, partialC, byCable], cRank),
  };
}

export async function dashboard() {
  const [equipment, circuitCount, connections, missingLocations, unverifiedLocations, tests, testsNeedingReview, openFaults, openMaintenance, categories, unlinked, duplicates, pendingDocuments] = await Promise.all([
    Equipment.countDocuments(live), Circuit.countDocuments({}), Connection.countDocuments({}), Equipment.countDocuments({ ...live, locationId: null }), Equipment.countDocuments({ ...live, locationId: t({ $ne: null }), locationVerified: false }),
    InsulationTest.countDocuments({}), InsulationTest.countDocuments(testNeedsReview()), FaultReport.countDocuments({ status: t({ $ne: "resolved" }) }), MaintenanceRecord.countDocuments({ status: "open" }),
    Equipment.aggregate([{ $match: { mergedIntoId: null } }, { $group: { _id: "$category", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
    // An end load, such as lighting, is not equipment that has to be registered. A supply of the panel is not something it feeds, and a busbar inside it is no separate item.
    Circuit.find({ kind: "load", destinationEquipmentId: null }).select("feederReference destinationText fedType").lean().then((l: any[]) => l.filter((c) => feedsOf(c) !== "load" && !nothingToRegister(c) && !SUPPLY_SOURCE.test(c.destinationText ?? "")).length),
    Equipment.aggregate([{ $match: { mergedIntoId: null } }, { $group: { _id: "$looseKey", items: { $push: { _id: "$_id", equipmentId: "$equipmentId" } }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $sort: { _id: 1 } }]),
    Document.countDocuments({ approvalStatus: "pending" }),
  ]);
  return { equipment, circuits: circuitCount, connections, missingLocations, unverifiedLocations, tests, testsNeedingReview, openMaintenanceIssues: openFaults + openMaintenance, openFaults, openMaintenance, categories: categories.map((c) => ({ category: c._id, count: c.count })), unregisteredPanels: unlinked, possibleDuplicates: duplicates.map((d) => d.items), pendingDocuments };
}

const aliasSet = async (aliases: string[], self: Types.ObjectId | null) => {
  const aliasKeys = [...new Set(aliases.map(idKey))];
  if (aliasKeys.length && await Equipment.exists({ ...live, _id: t({ $ne: self }), $or: [{ key: t({ $in: aliasKeys }) }, { aliasKeys: t({ $in: aliasKeys }) }] })) throw new HttpError(409, "alias_in_use", "One of these aliases already identifies other equipment");
  return { aliases, aliasKeys };
};

/** Every name leads to one record: nobody else may use this one, not as an alias and not as the name of a merged record. */
const freeName = async (key: string, self: Types.ObjectId | null) => { if (await Equipment.exists({ _id: t({ $ne: self }), $or: [{ key }, { aliasKeys: key }] })) throw new HttpError(409, "name_in_use", "This identifier already belongs to another record"); };
/** The stored location with exactly this code and text, made when it does not exist yet. */
async function locationFor(code: string | null, description: string | null) {
  const p = parseLocationCode(code), key = [code ?? "", "", description ?? ""].map(idKey).join("|");
  return (await Location.findOneAndUpdate({ key }, { $setOnInsert: { key, code, building: p?.building ?? null, buildingName: p?.buildingName ?? null, zone: p?.zone ?? null, levelM: p?.levelM ?? null, room: p?.room ?? null, roomName: p?.roomName ?? null, description, uncertain: p?.uncertain ?? ["Location code does not follow the known convention"] } }, { upsert: true, returnDocument: "after" }).lean())!._id;
}

export async function createEquipment(b: z.output<typeof createEquipmentSchema>, who: Actor) {
  const l = b.location?.code || b.location?.description ? b.location : null;
  const names = await aliasSet(b.aliases, null); await freeName(idKey(b.equipmentId), null);
  const place: any = l ? { locationId: await locationFor(l.code, l.description), provenance: { locationId: { ...manual(who, "entered with the new record", null), status: "needs_review" } } } : {};
  const { set } = await settle({ _id: null, locationId: place.locationId ?? null }, { roomId: b.roomId, wall: b.wall, position: b.position }, who, "entered with the new record"), notes: any = { ...place.provenance }, at: any = {};
  for (const [k, v] of Object.entries<any>(set)) if (k.startsWith("provenance.")) notes[k.slice(11)] = { ...v, status: "needs_review" }; else at[k] = v;
  const e = await Equipment.create({ equipmentId: b.equipmentId, key: idKey(b.equipmentId), looseKey: looseKey(b.equipmentId), name: b.name, description: b.description, category: b.category, voltage: b.voltage, ratedPowerKw: b.ratedPowerKw, ...names, ...place, ...at, provenance: notes } as any);
  await audit(who, { action: "equipment.create", entity: "equipment", entityId: e._id, changes: b });
  return equipmentDetail(String(e._id));
}

const stale = () => new HttpError(409, "record_changed", "Someone changed this record since you opened it. Reload and try again.");
const manual = (who: Actor, reason: string, before: any) => ({ ...(before ?? { raw: null, cell: null, sourceRecordId: null }), status: "verified", note: `${who.name}: ${reason}` });
const provOf = (doc: any, k: string) => doc.provenance?.[k];

/** Nobody else may have this place on the wall: in the same room, or without a room in the same zone and level. */
async function freePosition(e: { _id: any; roomId: any; wall: string | null; position: number | null }, square: string, session: ClientSession | null = null) {
  if (!e.position) return;
  const others = await Equipment.find({ ...live, _id: t({ $ne: e._id }), wall: e.wall, position: e.position, roomId: e.roomId ?? null } as any).select("equipmentId locationId").populate("locationId", PLACE).session(session).lean() as any[], other = others.find((o) => e.roomId || (o.locationId && squareOf(o.locationId) === square));
  if (other) throw new HttpError(409, "position_taken", `Position ${e.position} in this place already belongs to ${other.equipmentId}`);
}
/** Room, wall and position of one item: what changes, and what follows from it. */
async function settle(before: any, b: { roomId?: string | null; wall?: string | null; position?: number | null }, who: Actor, reason: string) {
  const set: any = {}, changes: any = {}, was: any = { roomId: before.roomId ?? null, wall: before.wall ?? null, position: before.position ?? null }, now = { ...was };
  let square = before.locationId ? squareOf(await Location.findById(before.locationId).lean()) : null;
  if (b.roomId !== undefined && String(b.roomId ?? "") !== String(was.roomId ?? "")) {
    // A wall belongs to its room, so it does not follow a panel to another one.
    Object.assign(now, { roomId: null, wall: null, position: null });
    if (b.roomId) {
      const room = await Room.findById(b.roomId).lean(); if (!room) throw notFound("Room");
      now.roomId = room._id;
      if (square !== squareOf(room)) {
        square = squareOf(room); set.locationId = await locationFor(roomCode(room), null); set.locationVerified = false; set["provenance.locationId"] = { ...manual(who, reason, provOf(before, "locationId")), status: "needs_review" }; changes.locationId = { before: before.locationId ?? null, after: set.locationId };
      }
    }
  }
  if (b.wall !== undefined && b.wall !== now.wall) { now.wall = b.wall; now.position = null; }
  if (b.position !== undefined) now.position = b.position;
  if (now.wall && !square) throw new HttpError(400, "invalid_input", "Record the location or room before the wall or corridor");
  if (now.position && !now.wall) throw new HttpError(400, "invalid_input", "Choose the wall or corridor before the position");
  for (const k of ["roomId", "wall", "position"]) if (String(now[k]) !== String(was[k])) { set[k] = now[k]; set[`provenance.${k}`] = manual(who, reason, provOf(before, k)); changes[k] = { before: was[k], after: now[k] }; }
  if (["roomId", "wall", "position"].some((k) => k in set)) await freePosition({ ...now, _id: before._id }, square ?? "");
  return { set, changes };
}
const roomCode = (r: any) => [r.building, r.zone, Number.isInteger(r.levelM) ? r.levelM.toFixed(1) : String(r.levelM)].filter(Boolean).join("-");

export async function patchEquipment(id: string, b: z.output<typeof patchEquipmentSchema>, who: Actor) {
  const before = await loadEquipment(id) as any, set: any = {}, changes: any = {};
  for (const k of ["name", "description", "category", "voltage", "ratedPowerKw"] as const) if (b[k] !== undefined && b[k] !== before[k]) {
    set[k] = b[k]; set[`provenance.${k}`] = manual(who, b.reason, provOf(before, k)); changes[k] = { before: before[k], after: b[k] };
  }
  const key = b.equipmentId ? idKey(b.equipmentId) : before.key;
  if (b.equipmentId && b.equipmentId !== before.equipmentId) {
    if (key !== before.key) { await freeName(key, before._id); b.aliases = [...(b.aliases ?? before.aliases).filter((a: string) => idKey(a) !== key && idKey(a) !== before.key), before.equipmentId]; }
    Object.assign(set, { equipmentId: b.equipmentId, key, looseKey: looseKey(b.equipmentId), "provenance.equipmentId": manual(who, b.reason, provOf(before, "equipmentId")) }); changes.equipmentId = { before: before.equipmentId, after: b.equipmentId };
  }
  if (b.aliases) { Object.assign(set, await aliasSet(b.aliases, before._id)); changes.aliases = { before: before.aliases, after: b.aliases }; }
  const spot = await settle(before, b, who, b.reason); Object.assign(set, spot.set); Object.assign(changes, spot.changes);
  if (b.verify) { set.verificationStatus = "verified"; changes.verificationStatus = { before: before.verificationStatus, after: "verified" }; }
  const done = await Equipment.updateOne({ _id: before._id, revision: b.revision }, { $set: set, $inc: { revision: 1 } });
  if (!done.matchedCount) throw stale();
  await audit(who, { action: "equipment.update", entity: "equipment", entityId: before._id, reason: b.reason, changes });
  return equipmentDetail(String(before._id));
}

export async function patchLocation(id: string, b: z.output<typeof patchLocationSchema>, who: Actor) {
  const before = await loadEquipment(id) as any;
  let locationId: Types.ObjectId | null = null;
  if (b.code || b.description) {
    const current = before.locationId ? await Location.findById(before.locationId).lean() : null;
    locationId = current && current.code === b.code && current.description === b.description ? current._id : await locationFor(b.code, b.description);
  } else if (b.verify) throw new HttpError(400, "invalid_input", "An empty location cannot be verified");
  // A wall belongs to its room, so it does not follow a panel to another place.
  const changed = String(before.locationId ?? "") !== String(locationId ?? ""), room = changed && before.roomId ? await Room.findById(before.roomId).lean() : null;
  // Another text for the same place leaves the item in its room.
  const moved = changed && !(room && locationId && squareOf(await Location.findById(locationId).lean()) === squareOf(room)), wall = b.wall !== undefined ? b.wall : moved ? null : before.wall ?? null, left = { ...(moved && before.roomId ? { roomId: null } : {}), ...(before.position && (moved || wall !== (before.wall ?? null)) ? { position: null } : {}) };
  if (wall && !locationId) throw new HttpError(400, "invalid_input", "Record the location before the wall or corridor");
  const set: any = { locationId, locationVerified: b.verify, ...left, ...(wall !== (before.wall ?? null) ? { wall, "provenance.wall": manual(who, b.reason, provOf(before, "wall")) } : {}), "provenance.locationId": { ...manual(who, b.reason, provOf(before, "locationId")), status: b.verify ? "verified" : "needs_review" } };
  if (b.verify) set.locationReports = before.locationReports.map((r: any) => ({ ...r, status: "closed" }));
  const done = await Equipment.updateOne({ _id: before._id, revision: b.revision }, { $set: set, $inc: { revision: 1 } });
  if (!done.matchedCount) throw stale();
  await audit(who, { action: b.verify ? "location.verify" : "location.update", entity: "equipment", entityId: before._id, reason: b.reason, changes: { before: before.locationId, after: locationId, code: b.code, ...left, ...(set.wall !== undefined ? { wall: { before: before.wall ?? null, after: wall } } : {}) } });
  return equipmentDetail(String(before._id));
}

/** Puts several panels on one wall. All of them or none: one changed record stops the whole request. */
export async function setWalls(b: z.output<typeof wallsSchema>, who: Actor) {
  await withTransaction(async (session) => {
    const found = new Map((await Equipment.find({ ...live, _id: t({ $in: b.items.map((i) => i.id) }) } as any).session(session).lean()).map((e: any) => [String(e._id), e]));
    for (const i of b.items) {
      const e = found.get(i.id.toLowerCase()); if (!e) throw notFound("Equipment");
      if (!e.locationId) throw new HttpError(409, "no_location", `${e.equipmentId} has no location. Record the location before the wall or corridor.`);
      if (e.revision !== i.revision) throw stale();
      const position = b.from !== undefined ? b.from + b.items.indexOf(i) : (e.wall ?? null) === b.wall ? e.position ?? null : null;
      if ((e.wall ?? null) === b.wall && (e.position ?? null) === position) continue;
      const done = await Equipment.updateOne({ _id: e._id, revision: i.revision }, { $set: { wall: b.wall, position, "provenance.wall": manual(who, b.reason, provOf(e, "wall")), ...(position ? { "provenance.position": manual(who, b.reason, provOf(e, "position")) } : {}) }, $inc: { revision: 1 } }, { session });
      if (!done.matchedCount) throw stale();
      await audit(who, { action: "location.wall", entity: "equipment", entityId: e._id, reason: b.reason, changes: { before: e.wall ?? null, after: b.wall, position: { before: e.position ?? null, after: position } } }, session);
    }
    // Checked when all have moved, so panels can swap places.
    if (b.from !== undefined) for (const e of await Equipment.find({ _id: t({ $in: b.items.map((i) => i.id) }) } as any).populate("locationId", PLACE).session(session).lean() as any[]) await freePosition(e, squareOf(e.locationId), session);
  });
  return { ok: true };
}

/** Rooms exist only on floors that the site has. */
async function roomFields(b: { name: string; building: string; zone: string | null; levelM: number; wall: string }, self: Types.ObjectId | null) {
  const at = (await locationMap()).buildings.find((x) => x.code === b.building);
  if (!at || !at.levels.includes(b.levelM) || (at.zones.length ? !b.zone || !at.zones.includes(b.zone) : b.zone !== null)) throw new HttpError(400, "invalid_input", "This building has no such zone or level");
  const key = [b.building, b.zone ?? "", b.levelM, idKey(b.name)].join("|"); if (await Room.exists({ key, _id: t({ $ne: self }) })) throw new HttpError(409, "room_exists", "This place already has a room with that name");
  return { key, name: b.name, building: b.building, buildingName: at.name, zone: b.zone, levelM: b.levelM, wall: b.wall };
}
export async function createRoom({ adopt, ...b }: z.output<typeof createRoomSchema>, who: Actor) {
  const fields = await roomFields(b, null), ids = adopt ? (await locationMap()).items.filter((i: any) => !i.roomId && i.building === b.building && i.zone === b.zone && i.levelM === b.levelM && i.place === adopt).map((i) => i._id) : [];
  let room: any;
  await withTransaction(async (session) => {
    [room] = await Room.create([{ ...fields, createdByName: who.name }], { session });
    // Their wall is not known yet: the documents name the room only. A panel that was on a wall of the zone keeps it.
    for (const e of await Equipment.find({ ...live, roomId: null, _id: t({ $in: ids }) } as any).session(session).lean() as any[]) {
      await Equipment.updateOne({ _id: e._id }, { $set: { roomId: room._id, "provenance.roomId": manual(who, `the documents place it in “${adopt}”`, provOf(e, "roomId")) }, $inc: { revision: 1 } }, { session });
    }
    await audit(who, { action: "room.create", entity: "room", entityId: room._id, changes: { ...b, items: ids } }, session);
  });
  return { ...room.toObject(), count: ids.length };
}
const roomForChange = async (id: string, revision: number) => { const r = await Room.findById(id).lean(); if (!r) throw notFound("Room"); if (r.revision !== revision) throw stale(); return r; };
export async function patchRoom(id: string, { revision, reason, ...b }: z.output<typeof patchRoomSchema>, who: Actor) {
  const before = await roomForChange(id, revision), fields = await roomFields(b, before._id), inside = await Equipment.countDocuments({ ...live, roomId: before._id });
  if (inside && squareOf(before) !== squareOf(b)) throw new HttpError(409, "room_in_use", `${inside} ${inside === 1 ? "item stands" : "items stand"} in this room. Take them out before moving the room.`);
  const done = await Room.findOneAndUpdate({ _id: before._id, revision }, { $set: fields, $inc: { revision: 1 } }, { returnDocument: "after" }).lean(); if (!done) throw stale();
  await audit(who, { action: "room.update", entity: "room", entityId: id, reason, changes: { before: { name: before.name, building: before.building, zone: before.zone, levelM: before.levelM, wall: before.wall }, after: b } });
  return done;
}
export async function deleteRoom(id: string, b: z.output<typeof deleteRoomSchema>, who: Actor) {
  const before = await roomForChange(id, b.revision);
  await withTransaction(async (session) => {
    const inside = await Equipment.countDocuments({ ...live, roomId: before._id }).session(session);
    if (inside) throw new HttpError(409, "room_in_use", `${inside} ${inside === 1 ? "item stands" : "items stand"} in this room. Take them out before removing the room.`);
    if (!(await Room.deleteOne({ _id: before._id, revision: b.revision }, { session })).deletedCount) throw stale();
    await audit(who, { action: "room.delete", entity: "room", entityId: id, reason: b.reason, changes: { before } }, session);
  });
}

/** A removed reading is stored as null and stays removed. */
const headingOf = (s: { heading?: unknown } | null) => s ? s.heading ?? null : SITE_HEADING;
export async function site() { return { heading: headingOf(await SiteSetting.findById("site").lean()) }; }
export async function patchSite(b: z.output<typeof siteSchema>, who: Actor) {
  const before = await SiteSetting.findOneAndUpdate({ _id: "site" }, { $set: { heading: b.heading, updatedByName: who.name } }, { upsert: true, returnDocument: "before" }).lean();
  await audit(who, { action: "site.heading", entity: "site", entityId: "site", reason: b.reason, changes: { before: headingOf(before), after: b.heading } });
  return site();
}

export async function reportLocation(id: string, note: string, who: Actor) {
  const e = await loadEquipment(id);
  await Equipment.updateOne({ _id: e._id }, { $push: { locationReports: { $each: [{ note, by: who.id, byName: who.name, at: new Date(), status: "open" }], $slice: -50 } } });
  await audit(who, { action: "location.report", entity: "equipment", entityId: e._id, reason: note });
}

/** Two names, one panel: everything moves to the kept record and the other name becomes a confirmed alias. */
export async function mergeEquipment(keepId: string, duplicateId: string, reason: string, who: Actor) {
  if (keepId === duplicateId) throw new HttpError(400, "invalid_input", "Choose two different records");
  await withTransaction(async (session) => {
    const keep = await Equipment.findOne({ _id: keepId, mergedIntoId: null }).session(session).lean() as any;
    const dup = await Equipment.findOne({ _id: duplicateId, mergedIntoId: null }).session(session).lean() as any;
    if (!keep || !dup) throw notFound("Equipment");
    const both = await Circuit.exists({ $or: [{ sourceEquipmentId: keep._id, destinationEquipmentId: dup._id }, { sourceEquipmentId: dup._id, destinationEquipmentId: keep._id }] }).session(session);
    if (both) throw new HttpError(409, "connected_records", "One of these feeds the other, so they cannot be the same equipment");
    const moved: Record<string, string[]> = {};
    for (const [model, field] of [[Circuit, "sourceEquipmentId"], [Circuit, "destinationEquipmentId"], [Connection, "sourceEquipmentId"], [Connection, "destinationEquipmentId"], [FaultReport, "equipmentId"], [MaintenanceRecord, "equipmentId"]] as [any, string][]) {
      const ids = (await model.find({ [field]: dup._id }).select("_id").session(session).lean()).map((d: any) => d._id);
      if (!ids.length) continue;
      moved[`${model.modelName}.${field}`] = ids.map(String);
      await model.updateMany({ _id: t({ $in: ids }) }, { [field]: keep._id }, { session });
    }
    await Document.updateMany({ equipmentIds: dup._id }, { $addToSet: { equipmentIds: keep._id } }, { session });
    const set: any = {};
    for (const k of ["description", "documentedType", "voltage", "ratedPowerKw", "checklist", "locationId"]) if (keep[k] === null && dup[k] !== null) { set[k] = dup[k]; if (provOf(dup, k)) set[`provenance.${k}`] = provOf(dup, k); }
    if (set.locationId) { set.locationVerified = dup.locationVerified; set.wall = dup.wall ?? null; set.roomId = dup.roomId ?? null; set.position = dup.position ?? null; for (const k of ["wall", "roomId", "position"]) if (provOf(dup, k)) set[`provenance.${k}`] = provOf(dup, k); }
    if (set.documentedType) { set.category = dup.category; if (provOf(dup, "category")) set["provenance.category"] = provOf(dup, "category"); }
    await Equipment.updateOne({ _id: keep._id }, { $set: set, $addToSet: { aliases: { $each: [dup.equipmentId, ...dup.aliases] }, aliasKeys: { $each: [dup.key, ...dup.aliasKeys] }, sourceRecordIds: { $each: dup.sourceRecordIds } }, $inc: { revision: 1 } }, { session });
    await Equipment.updateOne({ _id: dup._id }, { mergedIntoId: keep._id, aliasKeys: [], $inc: { revision: 1 } }, { session });
    await audit(who, { action: "equipment.merge", entity: "equipment", entityId: keep._id, reason, changes: { duplicate: dup.equipmentId, duplicateId, moved } }, session);
  });
  return equipmentDetail(keepId);
}

/** What a person may write as a load: anything except the panel's own supply or a bus coupling. */
function loadKind(text: string | null) {
  const { kind, flags } = classifyDescription(text);
  if (text && (kind === "incomer" || kind === "coupling" || SUPPLY_SOURCE.test(text))) throw new HttpError(400, "invalid_input", "This names a supply of the panel, not a load");
  // The panel's own main breaker stays a device, as in the workbook: it feeds nothing by itself.
  return { kind, flags };
}
/** Registered equipment with exactly this identifier. */
const named = async (x: string | null, session: ClientSession) => x ? await Equipment.findOne({ ...live, $or: [{ key: idKey(x) }, { aliasKeys: idKey(x) }] }).select("_id").session(session).lean() : null;
/** A panel that a circuit feeds and that is not registered yet. Its place is unknown until someone records it. */
async function registerPanel(name: string, who: Actor, reason: string, session: ClientSession) {
  if (name.length > 120) throw new HttpError(400, "invalid_input", "Give the panel its identifier, at most 120 characters");
  await freeName(idKey(name), null);
  const [e] = await Equipment.create([{ equipmentId: name, key: idKey(name), looseKey: looseKey(name), category: categoryFromId(name), provenance: { category: { raw: name, cell: null, sourceRecordId: null, status: "needs_review", note: "Inferred from the identifier" } } }] as any, { session });
  await audit(who, { action: "equipment.create", entity: "equipment", entityId: e!._id, reason, changes: { equipmentId: name } }, session);
  return e!;
}
/** A feeder number stands once on a panel. */
async function freeFeeder(panel: Types.ObjectId, f: string | null, self: Types.ObjectId | null, session: ClientSession) {
  const key = f && idKey(f); if (!key) return;
  const twin = (await Circuit.find({ sourceEquipmentId: panel, _id: t({ $ne: self }), feederTokens: key }).select("feederReference destinationText").session(session).lean()).find((c) => idKey(String(c.feederReference ?? "")) === key);
  if (twin) throw new HttpError(409, "feeder_in_use", `This panel already has a circuit ${twin.feederReference}${twin.destinationText ? ` (${twin.destinationText})` : ""}`);
}

/** A circuit that is not in the workbook, such as one read from a drawing. It gets the key a row of the workbook would get, so a later workbook offers its row as a change to this circuit and not as a second one. */
export async function createCircuit(panel: Types.ObjectId, b: z.output<typeof createCircuitSchema>, who: Actor) {
  let id = "";
  await withTransaction(async (session) => {
    const source = await Equipment.findOne({ _id: panel, ...live }).select("key").session(session).lean(); if (!source) throw notFound("Equipment");
    const { kind, flags: said } = loadKind(b.destinationText), dest = await named(b.destinationText, session) ?? (b.fedType === "panel" && kind === "load" ? await registerPanel(b.destinationText, who, b.reason, session) : null), by = (raw: string | null = null, read = true) => ({ ...manual(who, b.reason, null), raw, ...(read ? {} : { status: "needs_review" }) });
    if (dest?._id.equals(panel)) throw new HttpError(400, "invalid_input", "A circuit cannot feed its own source");
    await freeFeeder(panel, b.feederReference, null, session);
    const base = b.feederReference ? `circuit:${source.key}|${idKey(b.feederReference)}` : `circuit:${source.key}||${idKey(b.destinationText)}`; let n = 1;
    while (await Circuit.exists({ recordKey: `${base}#${n}` }).session(session)) n++;
    const cable = parseCable(b.cableType, b.cableSize), rating = parseProtection(b.rating, null, null), k = cable.value!, p = rating.value!;
    const last = await Circuit.findOne({ sourceEquipmentId: panel }).sort({ sheetOrder: -1 }).select("sheetOrder").session(session).lean();
    const [made] = await Circuit.create([{
      recordKey: `${base}#${n}`, sourceEquipmentId: panel, destinationEquipmentId: dest?._id ?? null, feederReference: b.feederReference, feederTokens: b.feederReference ? feederTokens(b.feederReference) : [], destinationText: b.destinationText, kind, fedType: kind === "load" ? b.fedType : null, voltage: b.voltage, sheetOrder: (last?.sheetOrder ?? 0) + 1,
      flags: [...said, ...cable.flags, ...rating.flags, ...(b.feederReference ? [] : ["no_feeder_reference"])], provenance: { destinationText: by(), ...(b.feederReference ? { feederReference: by() } : {}), ...(b.voltage ? { voltage: by() } : {}) },
    }], { session });
    id = String(made!._id); const refs: any = {};
    if (dest) await Connection.create([{ circuitId: made!._id, sourceEquipmentId: panel, destinationEquipmentId: dest._id, basis: "engineer_review" }], { session });
    if (b.cableType || b.cableSize) { const [c] = await Cable.create([{ ...k, circuitId: made!._id, cableType: b.cableType, rawSize: b.cableSize, searchKey: [b.cableType, b.cableSize].filter(Boolean).join(" ").toUpperCase(), flags: cable.flags, provenance: { ...(b.cableType ? { cableType: by(b.cableType) } : {}), ...(b.cableSize ? { crossSectionMm2: by(b.cableSize, k.crossSectionMm2 !== null) } : {}) } }], { session }); refs.cableId = c!._id; }
    if (b.deviceType || b.rating) { const [d] = await ProtectionDevice.create([{ circuitId: made!._id, deviceType: b.deviceType, ratedCurrentA: p.ratedCurrentA, poles: p.poles, curve: p.curve, flags: rating.flags, provenance: { ...(b.deviceType ? { deviceType: by() } : {}), ...(b.rating ? { ratedCurrentA: by(b.rating, p.ratedCurrentA !== null) } : {}) } }], { session }); refs.protectionDeviceId = d!._id; }
    if (Object.keys(refs).length) await Circuit.updateOne({ _id: made!._id }, { $set: refs }, { session });
    await audit(who, { action: "circuit.create", entity: "circuit", entityId: id, reason: b.reason, changes: b }, session);
  });
  return circuitDetail(id);
}

/** Only a circuit that a person added can go away again. Rows of the workbook, and circuits with history, stay. */
export async function deleteCircuit(id: string, b: z.output<typeof deleteCircuitSchema>, who: Actor) {
  await withTransaction(async (session) => {
    const before = await Circuit.findById(id).session(session).lean() as any; if (!before) throw notFound("Circuit");
    if (before.revision !== b.revision) throw stale();
    if (before.createdByImportId || before.sourceRecordIds.length) throw new HttpError(409, "circuit_documented", "This circuit is in the workbook, so it stays on record");
    const own = { circuitId: before._id };
    for (const m of [InsulationTest, FaultReport, MaintenanceRecord] as mongoose.Model<any>[]) if (await m.exists(own).session(session)) throw new HttpError(409, "circuit_in_use", "Tests or reports belong to this circuit, so it stays on record");
    const parts = { cable: await Cable.findOne(own).session(session).lean(), protection: await ProtectionDevice.findOne(own).session(session).lean() };
    for (const m of [Cable, ProtectionDevice, Connection] as mongoose.Model<any>[]) await m.deleteMany(own, { session });
    if (!(await Circuit.deleteOne({ _id: before._id, revision: b.revision }, { session })).deletedCount) throw stale();
    await audit(who, { action: "circuit.delete", entity: "circuit", entityId: id, reason: b.reason, changes: { before, ...parts } }, session);
  });
}

export async function patchCircuit(id: string, input: z.output<typeof patchCircuitSchema>, who: Actor) {
  await withTransaction(async (session) => {
    const b = { ...input };
    const before = await Circuit.findById(id).session(session).lean() as any;
    if (!before) throw notFound("Circuit");
    if (before.revision !== b.revision) throw stale();
    const set: any = {}, changes: any = {};
    if (b.destinationText !== undefined && b.destinationText !== before.destinationText) {
      const text = b.destinationText, entered = provOf(before, "destinationText");
      // A row that names the panel's own supply or a bus coupling is not a load. Changing its words would change the direction of the network.
      if (before.kind === "incomer" || before.kind === "coupling" || (before.kind === "load" && !before.destinationEquipmentId && SUPPLY_SOURCE.test(before.destinationText ?? ""))) throw new HttpError(409, "not_a_load", "This row names a supply or a coupling, not a load");
      if (!text && entered?.cell) throw new HttpError(400, "invalid_input", "The workbook names this load. Correct the name instead of removing it");
      const { kind, flags: said } = loadKind(text);
      // The exact identifier of registered equipment links to it, as in the workbook. A link that came from the earlier text goes with that text.
      const linked = before.destinationEquipmentId, old = linked && await named(before.destinationText, session);
      if (b.destinationEquipmentId === undefined && (!linked || (old && old._id.equals(linked)))) { const now = await named(text, session); if (now || linked) b.destinationEquipmentId = now ? String(now._id) : null; }
      set.destinationText = text; set.kind = kind;
      set.flags = [...before.flags.filter((x: string) => x !== "no_destination_recorded" && x !== "marked_cancelled"), ...said];
      set["provenance.destinationText"] = text ? manual(who, b.reason, entered) : null;
      changes.destinationText = { before: before.destinationText, after: text };
    }
    if (b.fedType !== undefined || set.kind) {
      const kind = set.kind ?? before.kind, type = kind === "load" ? b.fedType !== undefined ? b.fedType : before.fedType ?? null : null, text = set.destinationText !== undefined ? set.destinationText : before.destinationText;
      if (b.fedType && (kind !== "load" || (!before.destinationEquipmentId && SUPPLY_SOURCE.test(text ?? "")))) throw new HttpError(400, "invalid_input", "Only a circuit with a load can be marked as a load or a panel");
      if (type !== (before.fedType ?? null)) { set.fedType = type; changes.fedType = { before: before.fedType ?? null, after: type }; }
      const goes = b.destinationEquipmentId !== undefined ? b.destinationEquipmentId : before.destinationEquipmentId;
      if (type === "panel" && !goes && input.destinationEquipmentId === undefined && (b.fedType || set.destinationText)) b.destinationEquipmentId = String((await named(text, session) ?? await registerPanel(text, who, b.reason, session))._id);
    }
    if (b.destinationEquipmentId !== undefined && String(before.destinationEquipmentId) !== String(b.destinationEquipmentId)) {
      if (b.destinationEquipmentId) {
        if (b.destinationEquipmentId === String(before.sourceEquipmentId)) throw new HttpError(400, "invalid_input", "A circuit cannot feed its own source");
        if (!await Equipment.exists({ _id: b.destinationEquipmentId, ...live }).session(session)) throw notFound("Destination equipment");
      }
      await Connection.deleteOne({ circuitId: before._id }, { session });
      if (b.destinationEquipmentId) await Connection.create([{ circuitId: before._id, sourceEquipmentId: before.sourceEquipmentId, destinationEquipmentId: b.destinationEquipmentId, basis: "engineer_review" }], { session });
      set.destinationEquipmentId = b.destinationEquipmentId;
      set["provenance.destinationEquipmentId"] = manual(who, b.reason, provOf(before, "destinationText"));
      changes.destinationEquipmentId = { before: before.destinationEquipmentId, after: b.destinationEquipmentId };
    }
    if (b.feederReference !== undefined && b.feederReference !== before.feederReference) {
      const f = b.feederReference;
      await freeFeeder(before.sourceEquipmentId, f, before._id, session);
      set.feederReference = f; set.feederTokens = f ? feederTokens(f) : [];
      set["provenance.feederReference"] = manual(who, b.reason, provOf(before, "feederReference"));
      set.flags = [...(set.flags ?? before.flags).filter((x: string) => x !== "no_feeder_reference"), ...(f ? [] : ["no_feeder_reference"])];
      changes.feederReference = { before: before.feederReference, after: f };
    }
    // A spare has no load, so it has no place either.
    const at = (set.kind ?? before.kind) === "load" ? b.destinationPlace : before.destinationPlace ? null : undefined;
    if (b.destinationPlace && !at) throw new HttpError(400, "invalid_input", "Only a circuit with a load can have a destination location");
    if (at !== undefined && at !== (before.destinationPlace ?? null)) {
      set.destinationPlace = at; set["provenance.destinationPlace"] = at ? manual(who, b.reason, provOf(before, "destinationPlace")) : null;
      changes.destinationPlace = { before: before.destinationPlace ?? null, after: at };
    }
    if (b.voltage !== undefined && b.voltage !== (before.voltage ?? null)) {
      set.voltage = b.voltage; set["provenance.voltage"] = manual(who, b.reason, provOf(before, "voltage"));
      changes.voltage = { before: before.voltage ?? null, after: b.voltage };
    }
    for (const [part, model, field] of [["cable", Cable, "cableId"], ["protection", ProtectionDevice, "protectionDeviceId"]] as ["cable" | "protection", mongoose.Model<any>, string][]) {
      if (!b[part]) continue;
      const now = before[field] ? await model.findById(before[field]).session(session).lean() as any : null, pset: any = {};
      for (const [k, v] of Object.entries(b[part])) if (v !== undefined && v !== (now?.[k] ?? null)) { pset[k] = v; pset[`provenance.${k}`] = manual(who, b.reason, now && provOf(now, k)); changes[`${part}.${k}`] = { before: now?.[k] ?? null, after: v }; }
      if (!Object.keys(pset).length) continue;
      if (now) await model.updateOne({ _id: now._id }, { $set: pset, $inc: { revision: 1 } }, { session });
      else {
        const [made] = await model.create([{ circuitId: before._id }], { session });
        await model.updateOne({ _id: made!._id }, { $set: pset }, { session }); set[field] = made!._id;
      }
    }
    if (b.verify) { set.verificationStatus = "verified"; changes.verificationStatus = { before: before.verificationStatus, after: "verified" }; }
    await Circuit.updateOne({ _id: before._id }, { $set: set, $inc: { revision: 1 } }, { session });
    await audit(who, { action: "circuit.update", entity: "circuit", entityId: id, reason: b.reason, changes }, session);
  });
  return circuitDetail(id);
}

export async function addTest(circuitId: string, b: z.output<typeof createTestSchema>, who: Actor) {
  if (!await Circuit.exists({ _id: circuitId })) throw notFound("Circuit");
  const date = new Date(b.testDate);
  if (date > new Date()) throw new HttpError(400, "invalid_input", "The test date is in the future");
  const doc = await InsulationTest.create({ circuitId, testDate: date, resistanceMOhm: b.resistanceMOhm, resistanceOperator: b.resistanceOperator, testVoltage: b.testVoltage, recordedResult: b.recordedResult, instrument: b.instrument, technician: b.technician, remarks: b.remarks, enteredBy: who.id });
  await audit(who, { action: "test.create", entity: "circuit", entityId: circuitId, changes: b });
  return doc;
}
