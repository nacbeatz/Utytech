import mongoose, { Schema, model } from "mongoose";
import { DEVICE_TYPES, DOCUMENT_TYPES, EQUIPMENT_CATEGORIES, MAINTENANCE_TYPES, REVIEW_STATUSES, ROLES, SYMPTOMS } from "@utilitytech/shared/types";

mongoose.set("sanitizeFilter", true);
mongoose.set("strictQuery", true);

const Id = Schema.Types.ObjectId;
const nul = (type: any, extra: object = {}): any => ({ type, default: null, ...extra });
const provenance: any = {
  type: Map, default: {},
  of: new Schema({ raw: Schema.Types.Mixed, cell: String, sourceRecordId: Id, status: { type: String, enum: REVIEW_STATUSES }, note: String }, { _id: false }),
};
/** Fields shared by everything the importer can create, change and undo. */
const tracked = {
  provenance, flags: { type: [String], default: [] },
  verificationStatus: { type: String, enum: REVIEW_STATUSES, default: "needs_review" },
  revision: { type: Number, default: 0 },
  createdByImportId: nul(Id, { index: true }),
};
const opts = { timestamps: true, minimize: false } as const;

export const User = model("User", new Schema({
  username: { type: String, required: true, unique: true }, name: { type: String, required: true },
  role: { type: String, enum: ROLES, required: true }, passwordHash: { type: String, required: true, select: false },
  active: { type: Boolean, default: true }, tokenVersion: { type: Number, default: 0 },
  failedLogins: { type: Number, default: 0, select: false }, lockedUntil: nul(Date, { select: false }), lastLoginAt: nul(Date),
}, opts));

export const Equipment = model("Equipment", new Schema({
  equipmentId: { type: String, required: true }, key: { type: String, required: true }, looseKey: { type: String, required: true, index: true },
  aliases: { type: [String], default: [] }, aliasKeys: { type: [String], default: [], index: true },
  name: nul(String), description: nul(String), documentedType: nul(String), category: { type: String, enum: EQUIPMENT_CATEGORIES, required: true, index: true },
  locationId: nul(Id, { ref: "Location", index: true }), locationVerified: { type: Boolean, default: false },
  /** Wall of the room or place in the corridor, see PLACEMENTS. No document gives it; people add it. */
  wall: nul(String),
  /** A room that someone made on the Rooms page, and the place along the wall, see POSITIONS. */
  roomId: nul(Id, { index: true }), position: nul(Number),
  locationReports: { type: [new Schema({ note: String, by: Id, byName: String, at: Date, status: { type: String, enum: ["open", "closed"] } })], default: [] },
  voltage: nul(String), ratedPowerKw: nul(Number),
  /** Undated "installed / connected / switched on" ticks. Never a live state. */
  checklist: nul(new Schema({ installed: String, permanentConnection: String, switchedOn: String }, { _id: false })),
  photoIds: { type: [Id], default: [] }, documentIds: { type: [Id], default: [] }, sourceRecordIds: { type: [Id], default: [] },
  mergedIntoId: nul(Id, { index: true }), ...tracked,
}, opts).index({ key: 1 }, { unique: true }), "equipment");

export const Location = model("Location", new Schema({
  key: { type: String, required: true, unique: true }, code: nul(String), building: nul(String, { index: true }), buildingName: nul(String), zone: nul(String),
  levelM: nul(Number), room: nul(String), roomName: nul(String), description: nul(String), uncertain: { type: [String], default: [] },
  sourceRecordIds: { type: [Id], default: [] }, createdByImportId: nul(Id, { index: true }),
}, opts));

export const Circuit = model("Circuit", new Schema({
  recordKey: { type: String, required: true, unique: true },
  sourceEquipmentId: { type: Id, ref: "Equipment", required: true, index: true }, destinationEquipmentId: nul(Id, { ref: "Equipment", index: true }),
  feederReference: nul(String), feederTokens: { type: [String], default: [], index: true },
  destinationText: nul(String), kind: { type: String, enum: ["load", "spare", "incomer", "coupling", "device", "none"], default: "load" }, fedType: nul(String), voltage: nul(String), destinationPlace: nul(String),
  loadKw: nul(Number), cableId: nul(Id, { ref: "Cable" }), protectionDeviceId: nul(Id, { ref: "ProtectionDevice" }),
  sourceRecordIds: { type: [Id], default: [] }, sheetOrder: { type: Number, default: 0 }, ...tracked,
}, opts).index({ sourceEquipmentId: 1, sheetOrder: 1 }).index({ flags: 1 }));

export const Connection = model("Connection", new Schema({
  circuitId: { type: Id, ref: "Circuit", required: true, unique: true },
  sourceEquipmentId: { type: Id, required: true, index: true }, destinationEquipmentId: { type: Id, required: true, index: true },
  basis: { type: String, enum: ["exact_identifier", "engineer_review"], required: true }, linkedByImportId: nul(Id, { index: true }),
}, opts));

export const Cable = model("Cable", new Schema({
  circuitId: { type: Id, required: true, index: true }, cableType: nul(String), rawSize: nul(String), searchKey: { type: String, default: "" },
  conductorCount: nul(Number), crossSectionMm2: nul(Number), peMm2: nul(Number), includesProtectiveConductor: nul(Boolean), isBusbar: { type: Boolean, default: false },
  lengthM: nul(Number), route: nul(String), termination: nul(String), installationMethod: nul(String), installedRecord: nul(String), fireRated: nul(String), ...tracked,
}, opts));

export const ProtectionDevice = model("ProtectionDevice", new Schema({
  circuitId: { type: Id, required: true, index: true }, deviceType: nul(String, { enum: [...DEVICE_TYPES, null] }), manufacturer: nul(String), model: nul(String),
  poles: nul(Number), curve: nul(String), ratedCurrentA: nul(Number), breakingCapacityKa: nul(Number),
  overloadSettingA: nul(Number), shortCircuitSettingA: nul(Number), trS: nul(Number), tsdS: nul(Number), liA: nul(Number), iccDownstreamKa: nul(Number),
  groundProtection: nul(String), checkedText: nul(String), ...tracked,
}, opts), "protectionDevices");

export const InsulationTest = model("InsulationTest", new Schema({
  circuitId: { type: Id, required: true, index: true }, testDate: nul(Date), resistanceMOhm: nul(Number), resistanceOperator: nul(String),
  testVoltage: nul(Number), recordedResult: nul(String), rawResult: nul(Schema.Types.Mixed), rawValue: nul(Schema.Types.Mixed), rawDate: nul(Schema.Types.Mixed),
  instrument: nul(String), technician: nul(String), remarks: nul(String), sourceRecordId: nul(Id), enteredBy: nul(Id), ...tracked,
}, opts).index({ circuitId: 1, testDate: -1 }), "insulationTests");

export const FaultReport = model("FaultReport", new Schema({
  equipmentId: { type: Id, required: true, index: true }, circuitId: nul(Id), symptom: { type: String, enum: Object.keys(SYMPTOMS), required: true },
  observations: String, alarmCodes: [String], measurements: [new Schema({ quantity: String, value: String, unit: String }, { _id: false })],
  authorizationReference: nul(String), correctiveAction: nul(String), retestResult: nul(String),
  status: { type: String, enum: ["open", "in_progress", "resolved"], default: "open", index: true }, reportedBy: Id, reportedByName: String,
}, opts), "faultReports");

export const MaintenanceRecord = model("MaintenanceRecord", new Schema({
  equipmentId: { type: Id, required: true, index: true }, circuitId: nul(Id), faultReportId: nul(Id), type: { type: String, enum: MAINTENANCE_TYPES },
  title: String, details: nul(String), workOrder: nul(String), performedAt: nul(Date), status: { type: String, enum: ["open", "completed"], index: true }, recordedBy: Id, recordedByName: String,
}, opts), "maintenanceRecords");

export const DiagnosticGuide = model("DiagnosticGuide", new Schema({
  symptom: { type: String, enum: Object.keys(SYMPTOMS), index: true }, title: String, sourceReference: String, steps: [String],
  approvalStatus: { type: String, enum: ["draft", "approved"], default: "draft" }, createdBy: Id, approvedBy: nul(Id), approvedByName: nul(String), approvedAt: nul(Date),
}, opts), "diagnosticGuides");

export const Document = model("Document", new Schema({
  title: { type: String, required: true }, type: { type: String, enum: DOCUMENT_TYPES }, drawingNumber: nul(String), revision: nul(String),
  equipmentIds: { type: [Id], default: [], index: true }, faultReportId: { ...nul(Id), index: true }, originalName: String, storedName: { type: String, select: false }, mime: String, size: Number, sha256: { type: String, index: true },
  uploadedBy: Id, uploadedByName: String, approvalStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true }, reviewedByName: nul(String), reviewedAt: nul(Date),
}, opts));

export const ImportJob = model("ImportJob", new Schema({
  originalName: String, storedName: { type: String, select: false }, sha256: String, kind: { type: String, enum: ["feeder-workbook", "panel-register"] },
  status: { type: String, enum: ["uploaded", "validated", "committing", "committed", "reverted"], default: "uploaded" },
  worksheets: [new Schema({ name: String, rows: Number, supported: Boolean }, { _id: false })], worksheet: nul(String), firstDataRow: nul(Number), mapping: { type: Object, default: {} },
  headers: { type: Object, default: {} }, comments: { type: [Object], default: [] }, summary: { type: Object, default: null },
  baseline: nul(Number), commitSequence: nul(Number, { index: true }), uploadedBy: Id, uploadedByName: String, committedByName: nul(String), committedAt: nul(Date), revertedAt: nul(Date), revertedByName: nul(String), revertReason: nul(String),
}, opts), "importJobs");

/** Staging area: one row per source row. Kept after commit so every import can be explained and undone. */
export const ImportRow = model("ImportRow", new Schema({
  importJobId: { type: Id, required: true }, seq: Number, worksheet: String, row: Number, recordKey: String, contentHash: String,
  cells: [Object], facts: Object, flags: [String], action: { type: String, enum: ["create", "update", "unchanged", "conflict", "skip"] }, diff: [Object],
  targetId: nul(Id), targetRevision: nul(Number), decision: nul(String), decisionReason: nul(String), decidedByName: nul(String), undo: { type: [Object], default: [], select: false },
}, opts).index({ importJobId: 1, seq: 1 }).index({ importJobId: 1, action: 1 }), "importRows");

export const SourceRecord = model("SourceRecord", new Schema({
  importJobId: { type: Id, required: true, index: true }, workbook: String, fileSha256: String, worksheet: String, row: Number,
  recordKey: { type: String, index: true }, contentHash: String, version: Number, supersededById: nul(Id),
  cells: [new Schema({ cell: String, field: String, header: String, raw: Schema.Types.Mixed, mergedRange: String, comment: String }, { _id: false })],
}, opts), "sourceRecords");

export const AuditLog = model("AuditLog", new Schema({
  at: { type: Date, default: Date.now, index: true }, userId: nul(Id), userName: nul(String), action: { type: String, index: true }, entity: nul(String), entityId: nul(String), reason: nul(String),
  changes: nul(Object), ip: nul(String),
}, { minimize: false }), "auditLogs");

/** Rooms made by people. Rooms that only the documents name stay text in a location. */
export const Room = model("Room", new Schema({
  key: { type: String, required: true, unique: true }, name: { type: String, required: true }, building: { type: String, required: true }, buildingName: { type: String, required: true }, zone: nul(String), levelM: { type: Number, required: true },
  /** Wall of the zone or building it lies against, or its place away from the walls, see ROOM_PLACES. */
  wall: { type: String, required: true }, revision: { type: Number, default: 0 }, createdByName: nul(String),
}, opts));

/** One record, "site": facts about the whole site that people add. */
export const SiteSetting = model("SiteSetting", new Schema({ _id: String, heading: nul(Number), updatedByName: nul(String) }, opts), "siteSettings");

export const RateLimitHit = model("RateLimitHit", new Schema({ _id: String, hits: Number, resetAt: { type: Date, expires: 0 } }), "rateLimitHits");
/** `trusted` marks operators written by us; everything else in a filter is neutralised by sanitizeFilter. */
export const t = mongoose.trusted;
