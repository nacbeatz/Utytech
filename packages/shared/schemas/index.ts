import { z } from "zod";
import { DEVICE_TYPES, FED_TYPES, DOCUMENT_TYPES, EQUIPMENT_CATEGORIES, FEEDER_FIELDS, MAINTENANCE_TYPES, ROLES, SYMPTOMS, PLACEMENTS, POSITIONS, ROOM_PLACES, type FedType } from "../types/index.ts";

export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
const position = z.number().int().min(1).max(POSITIONS).nullable();
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

/** The only password policy: used by every flow that sets a password. */
export const passwordSchema = z.string().min(12, "Use at least 12 characters").max(128)
  .regex(/[a-z]/, "Add a lowercase letter").regex(/[A-Z]/, "Add an uppercase letter").regex(/\d/, "Add a digit");

export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, "Use 3 to 40 letters, digits, dots, dashes or underscores");
export const loginSchema = z.strictObject({ username: z.string().trim().toLowerCase().min(1).max(40), password: z.string().min(1).max(128) });
export const changePasswordSchema = z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema });
export const createUserSchema = z.strictObject({
  username: usernameSchema, name: text(120), role: z.enum(ROLES), password: passwordSchema,
});
export const patchUserSchema = z.strictObject({
  role: z.enum(ROLES).optional(), active: z.boolean().optional(), password: passwordSchema.optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
export const equipmentQuery = pageQuery.extend({
  q: z.string().trim().max(120).optional(),
  category: z.enum(EQUIPMENT_CATEGORIES).optional(),
  building: z.string().trim().max(20).optional(),
  location: z.enum(["known", "missing"]).optional(),
});
export const circuitQuery = pageQuery.extend({
  q: z.string().trim().max(120).optional(),
  flag: z.string().regex(/^[a-z_]{1,60}$/).optional(),
  test: z.enum(["review", "nok"]).optional(),
});
export const searchQuery = z.object({ q: z.string().trim().min(1).max(120), limit: z.coerce.number().int().min(1).max(50).default(20) });
export const graphQuery = z.object({ depth: z.coerce.number().int().min(1).max(5).default(1) });

export const createEquipmentSchema = z.strictObject({
  equipmentId: text(120), name: optText(200), description: optText(1000), category: z.enum(EQUIPMENT_CATEGORIES),
  voltage: optText(60), ratedPowerKw: z.number().positive().max(1e6).nullish().transform((v) => v ?? null),
  aliases: z.array(text(120)).max(20).default([]),
  location: z.strictObject({ code: optText(60), description: optText(300) }).nullable().default(null), wall: z.enum(PLACEMENTS).nullable().default(null), roomId: objectId.nullable().default(null), position: position.default(null),
});
/** Every technical change carries a reason and the revision it was based on. */
const change = { revision: z.number().int().min(0), reason: text(500) };
export const patchEquipmentSchema = z.strictObject({
  ...change,
  /** A new identifier. The old one is kept as an alias. */
  equipmentId: text(120).optional(),
  /** A room from the Rooms page. The item takes over the building, zone and level of its room. */
  roomId: objectId.nullable().optional(), wall: z.enum(PLACEMENTS).nullable().optional(), position: position.optional(),
  name: optText(200).optional(), description: optText(1000).optional(), category: z.enum(EQUIPMENT_CATEGORIES).optional(),
  voltage: optText(60).optional(), ratedPowerKw: z.number().positive().max(1e6).nullable().optional(),
  aliases: z.array(text(120)).max(20).optional(), verify: z.literal(true).optional(),
});
export const patchLocationSchema = z.strictObject({
  ...change, code: optText(60), description: optText(300), verify: z.boolean().default(false),
  /** Left out: the wall stays, unless the panel moves to another place. */
  wall: z.enum(PLACEMENTS).nullable().optional(),
});
export const wallsSchema = z.strictObject({
  items: z.array(z.strictObject({ id: objectId, revision: z.number().int().min(0) })).min(1).max(200).refine((v) => new Set(v.map((i) => i.id)).size === v.length, "Each panel can be listed once"),
  wall: z.enum(PLACEMENTS).nullable(), reason: text(500),
  /** Numbers the panels in list order, starting here. */
  from: z.number().int().min(1).max(POSITIONS).optional(),
}).refine((v) => v.from === undefined || (v.wall && v.from + v.items.length - 1 <= POSITIONS), { path: ["from"], message: `A wall or a part of the corridor has positions 1 to ${POSITIONS}` });
const roomPlace = { building: z.string().regex(/^[A-Z][A-Z0-9]{2}$/), zone: z.string().regex(/^[A-Z]\d(-[12])?$/).nullable(), levelM: z.number().min(-100).max(200) };
export const createRoomSchema = z.strictObject({ name: text(120), ...roomPlace, wall: z.enum(ROOM_PLACES), /** Also puts the items in it that the documents place here, under this text. */ adopt: text(300).nullable().default(null) });
export const patchRoomSchema = z.strictObject({ ...change, name: text(120), ...roomPlace, wall: z.enum(ROOM_PLACES) });
export const deleteRoomSchema = z.strictObject(change);
/** Compass reading of someone at the round-about who faces the buildings. null removes it. */
export const siteSchema = z.strictObject({ heading: z.number().int().min(0).max(359).nullable(), reason: text(500) });
export const locationReportSchema = z.strictObject({ note: text(1000) });
export const mergeEquipmentSchema = z.strictObject({ duplicateId: objectId, reason: text(500) });
const fedType = z.enum(Object.keys(FED_TYPES) as [FedType, ...FedType[]]);
/** As written, such as "400 V" or "24 V DC". A number alone means volts. */
const voltage = z.string().trim().max(20).nullable().transform((v) => !v ? null : /^\d+([.,]\d+)?$/.test(v) ? `${v} V` : v).refine((v) => v === null || /^\d+([.,/]\d+)* ?k?V( ?(AC|DC))?$/i.test(v), "Write the voltage as 400 V or 24 V DC");
export const patchCircuitSchema = z.strictObject({
  ...change,
  /** null removes a number that was entered by mistake. */
  feederReference: text(60).nullable().optional(),
  destinationEquipmentId: objectId.nullable().optional(),
  /** What the circuit feeds. The words of the workbook stay on record beside a correction. null removes a text that a person added. */
  destinationText: text(200).nullable().optional(),
  /** "panel" also registers the panel when it is not registered yet, and links to it. */
  fedType: fedType.nullable().optional(),
  /** Where a load stands that is not registered as equipment. null removes it. */
  destinationPlace: text(200).nullable().optional(),
  voltage: voltage.optional(),
  cable: z.strictObject({
    cableType: optText(120).optional(), conductorCount: z.number().int().min(1).max(200).nullable().optional(), crossSectionMm2: z.number().positive().max(5000).nullable().optional(), peMm2: z.number().positive().max(5000).nullable().optional(),
    lengthM: z.number().positive().max(100000).nullable().optional(), route: optText(300).optional(), termination: optText(300).optional(), installationMethod: optText(300).optional(),
  }).optional(),
  protection: z.strictObject({
    deviceType: z.enum(DEVICE_TYPES).nullable().optional(), manufacturer: optText(120).optional(), model: optText(120).optional(),
    poles: z.number().int().min(1).max(4).nullable().optional(), ratedCurrentA: z.number().positive().max(100000).nullable().optional(),
    breakingCapacityKa: z.number().positive().max(1000).nullable().optional(),
  }).optional(),
  verify: z.literal(true).optional(),
});
/** A circuit that is not in the workbook. Cable size and rating are written as on the drawing, and read like the cells of the workbook. */
export const createCircuitSchema = z.strictObject({
  feederReference: text(60).nullable().default(null), destinationText: text(200), fedType: fedType.nullable().default(null), voltage: voltage.default(null), reason: text(500),
  cableType: optText(120), cableSize: optText(60), deviceType: z.enum(DEVICE_TYPES).nullable().default(null), rating: optText(30),
});
export const deleteCircuitSchema = z.strictObject(change);
export const createTestSchema = z.strictObject({
  testDate: z.iso.date(), resistanceMOhm: z.number().min(0).max(1e9).nullable(), resistanceOperator: z.enum([">", "<", "="]).nullable(),
  testVoltage: z.number().positive().max(100000).nullish().transform((v) => v ?? null),
  recordedResult: z.enum(["OK", "NOK"]), instrument: optText(120), technician: optText(120), remarks: optText(1000),
});

const measurement = z.strictObject({ quantity: text(80), value: text(60), unit: text(20) });
export const faultReportSchema = z.strictObject({
  equipmentId: objectId, circuitId: objectId.nullish().transform((v) => v ?? null),
  symptom: z.enum(Object.keys(SYMPTOMS) as [keyof typeof SYMPTOMS, ...(keyof typeof SYMPTOMS)[]]),
  observations: text(4000), alarmCodes: z.array(text(60)).max(20).default([]),
  measurements: z.array(measurement).max(30).default([]),
  /** Reference to the site work permit / LOTO; required as soon as measurements are recorded. */
  authorizationReference: optText(120),
}).refine((v) => v.measurements.length === 0 || v.authorizationReference, {
  path: ["authorizationReference"], message: "Measurements need a site authorization / LOTO reference",
});
export const patchFaultSchema = z.strictObject({
  status: z.enum(["open", "in_progress", "resolved"]).optional(), correctiveAction: optText(4000).optional(), retestResult: optText(2000).optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to change");
export const maintenanceSchema = z.strictObject({
  equipmentId: objectId, circuitId: objectId.nullish().transform((v) => v ?? null),
  faultReportId: objectId.nullish().transform((v) => v ?? null),
  type: z.enum(MAINTENANCE_TYPES), title: text(200), details: optText(4000), workOrder: optText(80),
  performedAt: z.iso.date().nullish().transform((v) => v ?? null), status: z.enum(["open", "completed"]).default("open"),
});
export const guideSchema = z.strictObject({
  symptom: faultReportSchema.shape.symptom, title: text(200), sourceReference: text(300), steps: z.array(text(1000)).min(1).max(40),
});

/** Sent as multipart text fields, so lists arrive as JSON strings. */
export const documentMetaSchema = z.object({
  title: text(200), type: z.enum(DOCUMENT_TYPES), drawingNumber: optText(80), revision: optText(40),
  equipmentIds: z.string().max(4000).default("[]").transform((s, ctx) => {
    try { return z.array(objectId).max(50).parse(JSON.parse(s)); } catch { ctx.addIssue({ code: "custom", message: "Invalid equipment list" }); return z.NEVER; }
  }),
});
export const documentQuery = pageQuery.extend({ q: z.string().trim().max(120).optional(), status: z.enum(["pending", "approved", "rejected"]).optional() });
export const reviewDocumentSchema = z.strictObject({ approvalStatus: z.enum(["approved", "rejected"]) });

const column = z.string().regex(/^[A-Z]{1,2}$/);
export const validateImportSchema = z.strictObject({
  worksheet: z.string().max(100).optional(), firstDataRow: z.number().int().min(1).max(10000).optional(),
  mapping: z.partialRecord(z.enum(Object.keys(FEEDER_FIELDS) as [keyof typeof FEEDER_FIELDS, ...(keyof typeof FEEDER_FIELDS)[]]), column).optional(),
});
export const previewQuery = pageQuery.extend({
  action: z.enum(["create", "update", "unchanged", "conflict", "skip"]).optional(), flag: z.string().regex(/^[a-z_]{1,60}$/).optional(),
});
export const resolveConflictsSchema = z.strictObject({
  rowIds: z.array(objectId).max(500).optional(), all: z.literal(true).optional(), decision: z.enum(["accept_new", "keep_existing"]), reason: text(500),
}).refine((v) => v.all || v.rowIds?.length, "Choose the rows to resolve");
export const reasonSchema = z.strictObject({ reason: text(500) });
