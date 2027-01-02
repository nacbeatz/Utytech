import type { EquipmentCategory, Feeds } from "@utilitytech/shared/types";

/**
 * Pure interpretation rules. Each returns what the source text plainly says, or null plus a flag.
 * Nothing here guesses: a value that can be read two ways stays raw until an engineer reviews it.
 */
export interface Interpreted<T> { value: T | null; flags: string[] }

export const clean = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).replace(/\s+/g, " ").trim();
  return s === "" ? null : s;
};
/** Identity key: case and whitespace only. Punctuation stays significant. */
export const idKey = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
/** Used only to *suggest* that two identifiers may be the same thing (BH-DP3 / BH-DP.3, CB-DP1 / CB-DP1 (CULLET 10)). */
export const looseKey = (s: string) => s.toUpperCase().replace(/(\S)\s*\([^)]*\)\s*$/, "$1").replace(/[^A-Z0-9]/g, "");
export const feederTokens = (s: string) => [...new Set([idKey(s), ...s.toUpperCase().split(/[/\s]+/).filter(Boolean)])];

const isPlaceholder = (s: string) => /^[-?/0x\s]*$/i.test(s);

/** Belgian source: "7,53" is a decimal, but "1,218" could be 1.218 or 1218. */
export function parseDecimal(s: string): Interpreted<number> {
  if (/^\d{1,3},\d{3}$/.test(s)) return { value: null, flags: ["ambiguous_decimal"] };
  if (!/^\d+([.,]\d+)?$/.test(s)) return { value: null, flags: ["unparsed_number"] };
  return { value: Number(s.replace(",", ".")), flags: [] };
}

/** Positive numbers only: the workbook uses 0 for "not filled in", which must become null, not zero. */
export function positive(v: unknown): number | null {
  if (typeof v === "number") return v > 0 ? v : null;
  const s = clean(v);
  if (!s) return null;
  const n = parseDecimal(s).value;
  return n && n > 0 ? n : null;
}

export interface CableFacts { conductorCount: number | null; crossSectionMm2: number | null; peMm2: number | null; includesProtectiveConductor: boolean | null; isBusbar: boolean }
export function parseCable(typeRaw: unknown, sizeRaw: unknown): Interpreted<CableFacts> {
  const type = clean(typeRaw), size = clean(sizeRaw);
  const facts: CableFacts = { conductorCount: null, crossSectionMm2: null, peMm2: null, includesProtectiveConductor: null, isBusbar: /^busba+r/i.test(type ?? "") || /^K[XN][AX]/i.test(size ?? "") };
  if (!size || isPlaceholder(size)) return { value: facts, flags: size ? ["cable_placeholder"] : [] };
  if (facts.isBusbar) return { value: facts, flags: [] };
  const m = /^(\d{1,2})\s?([cGx])\s?(\d+(?:[.,]\d+)?)(?:\s?mm²)?(?:\s?XGB)?(?:\s(?:rm|re|sm))?(?:\s?Green)?(?:\s?[/+]?\s?PE\s?(\d+(?:[.,]\d+)?)\s?mm²)?$/i.exec(size);
  if (!m) return { value: facts, flags: ["complex_cable_notation"] };
  facts.conductorCount = Number(m[1]);
  facts.crossSectionMm2 = Number(m[3]!.replace(",", "."));
  facts.peMm2 = m[4] ? Number(m[4].replace(",", ".")) : null;
  facts.includesProtectiveConductor = m[2] === "G" ? true : null;
  return { value: facts, flags: facts.crossSectionMm2 > 630 ? ["implausible_cross_section"] : [] };
}

export interface ProtectionFacts { ratedCurrentA: number | null; poles: number | null; curve: string | null; deviceType: string | null; overloadSettingA: number | null; shortCircuitSettingA: number | null }
export function parseProtection(inRaw: unknown, overloadRaw: unknown, shortRaw: unknown): Interpreted<ProtectionFacts> {
  const out: ProtectionFacts = { ratedCurrentA: null, poles: null, curve: null, deviceType: null, overloadSettingA: null, shortCircuitSettingA: null };
  const flags: string[] = [];
  const rated = clean(inRaw), over = clean(overloadRaw), short = clean(shortRaw);
  if (rated && !isPlaceholder(rated)) {
    const m = /^([BCD])?(\d+(?:\.\d+)?)(?:\s?A)?(?:\/([1-4])p)?$/i.exec(rated);
    if (m) {
      out.ratedCurrentA = Number(m[2]);
      out.poles = m[3] ? Number(m[3]) : null;
      out.curve = m[1]?.toUpperCase() ?? null;
    } else if (/^\d+([.,]\d+)?-\d+([.,]\d+)?(\/[1-4]p)?$/i.test(rated)) flags.push("adjustable_range");
    else flags.push("complex_protection_notation");
  }
  if (over && !isPlaceholder(over)) {
    const mcb = /^(?:([BCD]) )?([1-4])x(\d+) MCB$/i.exec(over);
    if (typeof overloadRaw === "number") out.overloadSettingA = overloadRaw;
    else if (mcb) {
      // The sheet writes the device description in the I> column; the text itself names the device.
      out.deviceType = "MCB";
      out.curve ??= mcb[1]?.toUpperCase() ?? null;
      out.poles ??= Number(mcb[2]);
      if (out.ratedCurrentA && out.ratedCurrentA !== Number(mcb[3])) flags.push("rating_mismatch");
    } else if (/^[BCD]$/i.test(over)) out.curve ??= over.toUpperCase();
    else {
      if (/\bMCCB\b/.test(over)) out.deviceType = "MCCB";
      flags.push("unreviewed_protection_text");
    }
  }
  if (short && !isPlaceholder(short)) {
    if (typeof shortRaw === "number") out.shortCircuitSettingA = shortRaw;
    else flags.push("unreviewed_protection_text");
  }
  return { value: out, flags: [...new Set(flags)] };
}

export interface TestFacts { recordedResult: "OK" | "NOK" | "NOT_APPLICABLE" | null; resistanceMOhm: number | null; resistanceOperator: ">" | "<" | "=" | null; testDate: Date | null }
export function parseInsulation(resultRaw: unknown, valueRaw: unknown, dateRaw: unknown): Interpreted<TestFacts> | null {
  const result = clean(resultRaw), value = clean(valueRaw), date = clean(dateRaw);
  if (!result && !value && !date) return null;
  const out: TestFacts = { recordedResult: null, resistanceMOhm: null, resistanceOperator: null, testDate: null };
  const flags: string[] = [];
  if (result) {
    if (/^NOK\b/i.test(result)) out.recordedResult = "NOK";
    else if (/^NVT$/i.test(result)) out.recordedResult = "NOT_APPLICABLE";
    else if (/^OK\b/i.test(result)) out.recordedResult = "OK";
    else flags.push("unparsed_test_result");
  }
  // Both Greek omega (U+03A9) and the ohm sign (U+2126) occur in the workbook.
  const readValue = (s: string) => {
    const m = /^([<>])?\s?(\d+(?:[.,]\d+)?)\s?M\s?(?:[\u03A9\u2126]|ohm)$/i.exec(s);
    if (!m) { flags.push(/\bohm\)?$/i.test(s) && !/M\s?ohm/i.test(s) ? "unexpected_unit" : "unparsed_test_value"); return; }
    const n = parseDecimal(m[2]!);
    flags.push(...n.flags);
    if (n.value === null) return;
    if (n.value === 0) flags.push("zero_test_value");
    out.resistanceMOhm = n.value;
    out.resistanceOperator = (m[1] as ">" | "<" | undefined) ?? "=";
  };
  if (valueRaw instanceof Date) flags.push("test_value_is_date");
  else if (value) readValue(value);
  else if (result && !/^(OK|NOK|NVT)$/i.test(result)) {
    // Some testers typed the measurement next to the result: "OK (342 MOhm)".
    const inner = /^N?OK\s?\(\s?([^()]+?)\)?$/i.exec(result);
    if (inner) readValue(inner[1]!); else flags.push("unparsed_test_value");
  }
  if (dateRaw instanceof Date) out.testDate = dateRaw;
  else if (date) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
    const d = m ? new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]))) : null;
    if (d && d.getUTCMonth() === Number(m![2]) - 1) out.testDate = d; else flags.push("invalid_test_date");
  }
  if (!out.testDate && !flags.includes("invalid_test_date") && out.recordedResult !== "NOT_APPLICABLE") flags.push("missing_test_date");
  return { value: out, flags: [...new Set(flags)] };
}

/** How a description names its destination. "Incomer from X" points the other way, so it is never linked as an outgoing feed. */
export function classifyDescription(desc: string | null): { kind: "load" | "spare" | "incomer" | "coupling" | "device" | "none"; flags: string[] } {
  if (!desc) return { kind: "none", flags: ["no_destination_recorded"] };
  if (/^coupling\b/i.test(desc)) return { kind: "coupling", flags: ["bus_coupling"] };
  if (/^(incomer from|spare inlet|main inlet)\b/i.test(desc)) return { kind: "incomer", flags: ["incoming_supply_row"] };
  if (/^(spare|reserve|leeg)\b/i.test(desc)) return { kind: "spare", flags: [] };
  if (/^(hoofdschakelaar|main circuit-?breaker|main switch|control circuit)\b/i.test(desc)) return { kind: "device", flags: [] };
  return { kind: "load", flags: /\bcancelled\b/i.test(desc) ? ["marked_cancelled"] : [] };
}

/**
 * Main transformers ("TRF 3_2500kVA AF / Transfo T7369"), generators ("GEN1", "AWH-generator"), solar panels ("Zonnepanelen") and UPS outputs ("From Double Converison 400kVA UPS F7", "… UPS OUTPUT") are listed among a panel's own rows, like loads.
 * The site owner decided (28/12/2026) to show them as the panel's supply, marked as not verified. The stored record is unchanged.
 */
export const SUPPLY_SOURCE = /^(TRF\s*\d+[_\s]+\d+\s*kVA\b|GEN\s*\d+$|AWH-generator$|(incomer\s+)?zonnepanelen$|from\b.*\bUPS\b|.*\bUPS output$)/i;

/** "Boosting transformer corridor lighting" is lighting, whatever stands beside it. "PANEL ROOM PF09" is a room. */
const NAMES_LOAD = /light|verlicht|socket|stopcontact|heater|verwarm|\bfans?\b|va[ck]uu?m|\bpanel room\b/i;
const namesPanel = (text: string | null) => !!text && !/busbar|\bin the panel\b/i.test(text)
  && (/\b(panel|cabinet)\b/i.test(text) || /(^|[\s-])(F?MCC|LCC|PLC|MDP|RIO)[-_.]?\d*\b/.test(text) || /(^|(?<!\b[Bb][Aa][Cc][Kk])-)(DPG?|UPG?|UDP|AUP|LP)[-_.]?\d*\b/.test(text));
/** What a name in the workbook says that a circuit feeds, for as long as nobody has chosen. Everything unknown counts as an end load. */
export const feedsByName = (text: string | null): Feeds => NAMES_LOAD.test(text ?? "") ? "load" : namesPanel(text) ? "panel" : /\b(transformers?|transfo|trafo)\b/i.test(text ?? "") ? "transformer" : /\bbus-?bars?\b/i.test(text ?? "") ? "busbar" : "load";

/** Rows that are no separate item to register: the busbar inside the panel itself, and an arriving supply ("Aankomst"). Only the dashboard count leaves them out. */
export const nothingToRegister = (c: { feederReference?: string | null; destinationText?: string | null }) => /\bbus-?bar in the panel\b/i.test(c.destinationText ?? "") || /^aankomst\b/i.test(c.feederReference ?? "");

/** A panel's own row for its incoming side, such as "Incomer from TR-DP1.2" or "Spare Inlet TR-DPS". Listed as supply, not drawn: the map draws the feeder recorded at the supplying panel. */
export const INCOMER_ROW = /^(incomer from|spare inlet)\b/i;

/** Site owner (28/12/2026): TR-DPS is on the spare transformer and feeds a panel when that panel's own transformer fails. */
export const STANDBY_PANEL = /^TR-DPS$/i, STANDBY_INLET = /^spare inlet TR-DPS\b/i;

/** Category from the identifier when no document states a type. Always stored as "inferred". */
export function categoryFromId(id: string): EquipmentCategory {
  const s = id.toUpperCase();
  if (/(^|-)FMCC/.test(s)) return "Safety panel";
  if (/MCC/.test(s)) return "MCC";
  if (/MDP/.test(s)) return "MDP";
  if (/TRANSFORMER|^TR[ .]\d/.test(s)) return "Transformer";
  if (/(^|-)LP\.?\d/.test(s)) return "Lift panel";
  if (/(^|-)(UDP|UPG|UPB?|AUP)[.\d]*$/.test(s)) return "UPS panel";
  if (/COMP|VSD/.test(s)) return "Compressor";
  if (/DP|PANEL/.test(s)) return "DP";
  return "Other";
}
export function categoryFromType(type: string | null): EquipmentCategory | null {
  if (!type) return null;
  const table: [RegExp, EquipmentCategory][] = [
    [/^MCC$/i, "MCC"], [/^UPS panel/i, "UPS panel"], [/^UPS/i, "UPS"], [/^MV switchgear/i, "Switchgear"], [/^Transformer/i, "Transformer"],
    [/^Generator$/i, "Generator"], [/^PFC/i, "Compensation"], [/^Lift/i, "Lift panel"], [/safety/i, "Safety panel"],
    [/LV main panel/i, "MDP"], [/^Distribution/i, "DP"],
  ];
  return table.find(([re]) => re.test(type))?.[1] ?? "Other";
}

export interface LocationCode { building: string; zone: string | null; levelM: number | null; room: string | null; buildingName: string | null; roomName: string | null; uncertain: string[] }
/** Site convention, kept as data so another site can supply its own table. Codes that do not fit are left undecoded. */
/** CT1 and GAL are the location codes on the Lahti drawings of 22/03/2026. */
export const LOCATION_CONVENTION = {
  // A zone may have two parts, such as A2-1. There is no level 1 or 2, so F10-A2-1-9.0 can only mean part 1 at +9.0.
  pattern: /^([A-Z][A-Z0-9]{2})(?:-(?!\d+\.\d)([A-Z]\d?(?:\(\d(?:-\d)?\)|-[12](?=-|$))?))?(?:-(-?\d+(?:\.\d+)?))?(?:-([A-Z0-9*]{2,3}))?$/,
  buildings: { UTB: "Utility building", F10: "Furnace building 10", F20: "Furnace building 20", BAH: "Batch house", ADB: "Administration building", GUH: "Guard house (pedestrian)", DSB: "Distribution building", AWH: "Automated warehouse", LPG: "LPG building", TRG: "Truck guard", CPK: "Car park", BRG: "Bridges between F10 and Utility", CT1: "Cullet tower 1", GAL: "Gallery" } as Record<string, string>,
  rooms: {
    LVR: "Low voltage room", FPR: "Fan Panel Room Right", FPL: "Fan Panel Room Left", VPR: "Vacuum Panel Room", FH1: "Forehearth 1", FH2: "Forehearth 2 zone", FH3: "Forehearth 3 zone", FH4: "Forehearth 4 zone",
    CPH: "Compressor hall", FUR: "Furnace", FRR: "Fan Room Right", FRL: "Fan Room Left", VCC: "Vacuum Corner", UPS: "UPS Room", GPR: "Ground Level Panel Room", UTR: "Utilities Technical Room", STR: "Safety Transformer Room",
    CFS: "Chimney Filtration System", FLR: "Female Locker Room", MLR: "Male Locker Room", CNC: "Canteen Corridor", RPL: "Re-Palletizer", UTW: "Utilities Workshop", MTR: "Monosection Training Room", HSE: "HSE Office Corridor",
    PEL: "Pallet Elevator", CRR: "Corner Reserve Room", LTR: "Technical Room Left Side", RTR: "Technical Room Right Side", FCR: "Fusion Pool Control Room", BMR: "Bottero Machine Room", BTR: "Bottero Timing Room", BTH: "Bottero Timing Room Hallway",
    CRA: "Cullet Return Area", RFR: "Right Rotary Filter Room", RFL: "Left Rotary Filter Room", CPC: "Control Panel Corner", COE: "Cold End", SWP: "Shrinking Wrap Pallet", BFC: "Batch & Furnace Control Room", LCR: "Lahti Control Room",
    FPF: "Fan Panel Room Furnace", FRF: "Fan Room Furnace", FSS: "Fire Suppression System Room", CPR: "Compressor Panel Room", MVC: "Medium Voltage Corridor", GSR: "Generator Synchronisation Room", FGS: "Furnace Gas Skid",
  } as Record<string, string>,
};
export function parseLocationCode(code: string | null, convention = LOCATION_CONVENTION): LocationCode | null {
  const m = code ? convention.pattern.exec(code.trim()) : null;
  if (!m || !convention.buildings[m[1]!]) return null;
  const uncertain: string[] = [];
  let zone = m[2] ?? null;
  if (zone?.includes("(")) {
    const single = /^([A-Z])\((\d)\)$/.exec(zone);
    if (single) zone = single[1]! + single[2]!; // Y(4) -> Y4, per the specification example
    else uncertain.push("Zone is recorded as a range");
  }
  if (!zone) uncertain.push("Zone not recorded");
  const room = m[4] && m[4] !== "XX" ? m[4] : null;
  if (!room) uncertain.push("Room not specified");
  else if (!convention.rooms[room]) uncertain.push(`Room code ${room} is not in the site legend`);
  if (m[3] === undefined) uncertain.push("Level not recorded");
  return { building: m[1]!, zone, levelM: m[3] === undefined ? null : Number(m[3]), room, buildingName: convention.buildings[m[1]!]!, roomName: room ? convention.rooms[room] ?? null : null, uncertain };
}

/** Site owner (29/12/2026), from the compass drawn on the site plan: facing the buildings at the round-about is facing east. Used until an administrator saves or removes a reading. */
export const SITE_HEADING = 90;
/** A2-1 and A2-2 are the two parts of A2 on the Site Mobilisation Plan (12/03/2025). Most documents say only A2; that zone is listed as long as something is recorded there. */
/** Site owner (28/12/2026): zones Y in Utility and A in the furnace buildings, with these levels. Shown even where nothing is recorded yet. */
export const SITE_GRID: Record<string, { zones: string[]; levels: number[] }> = {
  UTB: { zones: ["Y1", "Y2", "Y3", "Y4"], levels: [9, 5.5, 0, -3.7] }, F10: { zones: ["A1", "A2-1", "A2-2", "A3", "A4"], levels: [9, 5.5, 0] }, F20: { zones: ["A1", "A2-1", "A2-2", "A3", "A4"], levels: [9, 5.5, 0] },
  // Site owner (29/12/2026): panels stand in a room on its right side at 0.0. No zones are known.
  AWH: { zones: [], levels: [0] },
  // Site owner (31/12/2026): counted from the left, the Batch house side. The first is where Y1 and A1 start, and all four are at +9.0. The code BRG is ours; no document has one.
  BRG: { zones: ["B1", "B2", "B3", "B4"], levels: [9] },
};
/** The place in a register line, without the level, footnote marks and phrases that only say it is unknown. */
export const placeText = (s: string | null | undefined) => { const v = (s ?? "").replace(/^Level [^|]*\|\s*/i, "").replace(/\s*\(\d+\)$/, "").trim(); return v && !/^(room not known|location not known|not on plans|not shown\b.*)$/i.test(v) ? v : null; };
/**
 * Ratings that the register states only inside its function text, such as "Transformer 2500 kVA 26/0.4 kV". Read from the record, never stored.
 * A rating of something else in the text (a panel "on 120 kVA UPS") is not taken over.
 */
export function ratingsOf(description: string | null | undefined, category: string) {
  const d = description ?? "", all = (rx: RegExp) => [...d.matchAll(rx)].map((m) => m[1]!);
  const fans = /\((\d+)x(\d+(?:\.\d+)?) kW\)/.exec(d), kva = ["Transformer", "Generator", "UPS"].includes(category) ? all(/\b(\d+) kVA\b/g) : [], kvar = category === "Compensation" ? all(/\b(\d+) kVAr\b(?! step)/g) : [];
  return {
    voltage: /\b(\d+(?:\.\d+)?\/\d+(?:\.\d+)? k?V)\b/.exec(d)?.[1] ?? /\b(\d+ VAC \/ \d+ VDC)\b/.exec(d)?.[1] ?? /^(\d+(?:\.\d+)? kV)\b/.exec(d)?.[1] ?? /, (\d+(?:\.\d+)? kV)\)$/.exec(d)?.[1] ?? null,
    power: fans ? `${fans[1]} × ${fans[2]} kW` : kva.length ? kva.map((v) => `${v} kVA`).join(" and ") : kvar.length === 1 ? `${kvar[0]} kVAr` : null,
  };
}
/** Where a recorded location belongs on the overview. Read from the record, never stored. A zone range such as Y(1-4) is no single zone. */
export function placeOf(l: { building?: string | null; zone?: string | null; levelM?: number | null; room?: string | null; roomName?: string | null; description?: string | null; buildingName?: string | null }) {
  const text = placeText(l.description), roof = /^Level Roof\b/i.test(l.description ?? "");
  return {
    building: l.building ?? (/\butility building\b/i.test(l.description ?? "") ? "UTB" : null), zone: l.zone && /^[A-Z]\d(-[12])?$/.test(l.zone) ? l.zone : l.zone ? null : /\bUB-(Y\d)\b/.exec(l.description ?? "")?.[1] ?? null, levelM: l.levelM ?? null, room: l.room ?? null,
    place: l.roomName ?? (text && text.toLowerCase() !== l.buildingName?.toLowerCase() ? text : null), roof,
  };
}

/** What the register says about a transformer: "Transformer 2500 kVA 26/0.4 kV (KT-7367); feeds TR-DP1.1". */
export function transformerNote(description: string | null | undefined) {
  const m = /\bKT-(\d{4})\b.*\bfeeds\s+(.+)$/i.exec(description ?? "");
  return m ? { serial: m[1]!, feeds: m[2]!.split(/\s+\/\s+/).map(idKey) } : null;
}
/** What identifies a supply in a workbook row: the serial number in "TRF 1_2500kVA AF - TR7367" or "... / Transfo T7369", or the name of a generator such as "GEN1". */
export const supplyMark = (text: string | null | undefined) => /\bTR?(\d{4})\b/i.exec(text ?? "")?.[1] ?? /^\s*(GEN)\s*(\d+)\s*$/i.exec(text ?? "")?.slice(1).join("").toUpperCase() ?? null;
/** Confirmed by the site owner (28/12/2026), because the files do not prove these links. */
export const OWNER_LINKS = [{ equipment: "TR WAREHOUSE", mark: "7859", panel: "TR-DP-AWH-1" }, ...[1, 2, 3, 4].map((n) => ({ equipment: `GENERATOR-${n}`, mark: `GEN${n}`, panel: "SYNCHRONIZATION PANEL" }))];
