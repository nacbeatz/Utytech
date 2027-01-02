export const ROLES = ["viewer", "electrician", "engineer", "administrator"] as const;
export type Role = (typeof ROLES)[number];

/** Central permission matrix. Server routes and UI visibility both read this one table. */
export const PERMISSIONS = {
  "records:read": ["viewer", "electrician", "engineer", "administrator"],
  "reports:read": ["electrician", "engineer", "administrator"],
  "reports:write": ["electrician", "engineer", "administrator"],
  "pending:read": ["engineer", "administrator"],
  "documents:upload": ["engineer", "administrator"],
  "technical:approve": ["engineer", "administrator"],
  /** Change or verify equipment, locations and circuits that are already on record, and merge duplicates. */
  "records:edit": ["administrator"],
  "imports:read": ["engineer", "administrator"],
  "imports:manage": ["administrator"],
  "users:manage": ["administrator"],
  "audit:read": ["administrator"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role | undefined, permission: Permission): boolean =>
  !!role && (PERMISSIONS[permission] as readonly Role[]).includes(role);

export const REVIEW_STATUSES = ["interpreted", "needs_review", "verified"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Where one technical value came from. `raw` is always the untouched source value. */
export interface Provenance {
  raw: string | number | null;
  cell: string | null;
  sourceRecordId: string | null;
  status: ReviewStatus;
  note?: string | null;
}

export const EQUIPMENT_CATEGORIES = [
  "MDP", "MCC", "DP", "UPS panel", "UPS", "Transformer", "Switchgear", "Generator", "Compensation",
  "Motor", "Pump", "Compressor", "Chiller", "Fan", "VFD", "Lift panel", "Safety panel", "Machine", "Other",
] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];

/** Walls as seen by someone standing at the round-about and facing the buildings. Fixed names, so everyone means the same wall. */
export const WALLS = ["front", "back", "left", "right"] as const;
export type Wall = (typeof WALLS)[number];
/** Places in the corridor, along its length as seen from the entrance (the round-about): front is the near end, back the far end, left and right are its sides. */
export const CORRIDOR = ["corridor_front", "corridor_center", "corridor_back", "corridor_left", "corridor_right"] as const;
/** Where a panel or a room stands: against a wall, or in the corridor. Stored in the field "wall". */
export const PLACEMENTS = [...WALLS, ...CORRIDOR] as const;
export type Placement = (typeof PLACEMENTS)[number];
/** A room can also stand free in the middle of its zone, or be a small one behind what stands there (the furnace), in line with its right side. */
export const ROOM_PLACES = [...PLACEMENTS, "middle", "behind"] as const;
export type RoomPlace = (typeof ROOM_PLACES)[number];
export const inCorridor = (p: RoomPlace): p is (typeof CORRIDOR)[number] => p.startsWith("corridor_");
/** Places along one wall or in one part of the corridor, numbered from left to right as seen by someone inside who faces that wall. */
export const POSITIONS = 20;
/** Compass bearing a wall faces. The front wall faces the person at the round-about, so it faces opposite to where they look. */
export const wallBearing = (w: Wall, heading: number) => (heading + { front: 180, left: 270, back: 0, right: 90 }[w]) % 360;
export const compassPoint = (bearing: number) => ["North", "North-east", "East", "South-east", "South", "South-west", "West", "North-west"][Math.round(bearing / 45) % 8]!;

export const DEVICE_TYPES = ["MCB", "MCCB", "ACB", "FUSE", "RCD", "OVERLOAD_RELAY", "MOTOR_PROTECTION_SWITCH", "ELECTRONIC_TRIP_UNIT"] as const;

/** What a circuit feeds, as chosen by a person: another panel, a transformer or busbar on the way, or an end load. */
export const FED_TYPES = { panel: "Panel", transformer: "Transformer", busbar: "Busbar", fan: "Fan", motor: "Motor", pump: "Pump", lighting: "Lighting", sockets: "Sockets", heating: "Heating", conveyor: "Conveyor", other: "Other load" } as const;
export type FedType = keyof typeof FED_TYPES;
/** These pass the power on, so they are not end loads. */
export const PASSES_ON = ["panel", "transformer", "busbar"] as const;
export type Feeds = (typeof PASSES_ON)[number] | "load";

export const SYMPTOMS = {
  no_power: "No power",
  breaker_tripping: "Breaker tripping",
  motor_not_starting: "Motor not starting",
  overload: "Overload",
  vfd_fault: "VFD fault",
  earth_fault: "Earth-fault indication",
  low_voltage: "Low voltage",
  phase_loss: "Phase loss",
  control_fault: "Control fault",
  communications_fault: "Communications fault",
  overheating: "Overheating",
  unknown: "Unknown fault",
} as const;
export type Symptom = keyof typeof SYMPTOMS;

export const DOCUMENT_TYPES = [
  "single-line diagram", "schematic", "panel drawing", "cable schedule", "manual", "floor plan",
  "datasheet", "inspection report", "photograph", "source file",
] as const;

export const MAINTENANCE_TYPES = ["work order", "repair", "replacement", "inspection", "retest"] as const;

/** Columns of the feeder workbook the importer understands; the mapping is editable per import. */
export const FEEDER_FIELDS = {
  panel: "Panel (Bordnaam)",
  feeder: "Feeder (Vertrek)",
  description: "Destination / description (Omschrijving)",
  cableType: "Cable type (Type kabel)",
  cableSize: "Cable section (Doorsnede mm²)",
  cableLength: "Cable length (Lengte m)",
  ratedCurrent: "In (A)",
  overload: "I> (A)",
  shortCircuit: "I>> (A)",
  breakingCapacity: "Breaking capacity (KV kA)",
  tr: "Tr (s)",
  tsd: "Tsd (s)",
  li: "Li (A)",
  icc: "Icc downstream (kA)",
  loadKw: "Motor kW",
  testResult: "Insulation OK/NOK",
  testValue: "Insulation value (Waarde)",
  testDate: "Test date (Datum uitvoering)",
  cableInstalled: "Cable installed (Geïnstalleerd)",
  groundProtection: "Ground protection",
  cableCalculation: "Cable calculation OK/NOK",
  checked: "Checked (Gecontroleerd)",
  safetyCircuit: "Safety / critical circuit",
  firedCable: "Fire-rated cable",
  location: "Location",
  panelType: "Panel type",
} as const;
export type FeederField = keyof typeof FEEDER_FIELDS;
export type FeederMapping = Partial<Record<FeederField, string>>;
