import type { FeederField } from "@utilitytech/shared/types";
import { categoryFromId, categoryFromType, classifyDescription, clean, feederTokens, idKey, looseKey, parseCable, parseInsulation, parseLocationCode, parseProtection, positive } from "./normalize.ts";
import { sha256, type SourceCell, type SourceRow } from "./readers.ts";

export interface StagedRow extends SourceRow { recordKey: string | null; contentHash: string; facts: any; flags: string[]; skip?: string }
type Prov = Record<string, { raw: unknown; cell: string | null; status: "interpreted" | "needs_review"; note?: string }>;

const hashCells = (cells: SourceCell[]) => sha256(JSON.stringify(cells.filter((c) => c.field).map((c) => [c.field, c.raw instanceof Date ? c.raw.toISOString() : c.raw]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
const reader = (row: SourceRow) => {
  const by = new Map(row.cells.filter((c) => c.field).map((c) => [c.field!, c]));
  return {
    raw: (f: string) => by.get(f)?.raw ?? null,
    prov: (f: string, interpreted: boolean, note?: string) => { const c = by.get(f); return { raw: (c?.raw instanceof Date ? c.raw.toISOString().slice(0, 10) : c?.raw) ?? null, cell: c?.cell ?? null, status: interpreted ? "interpreted" as const : "needs_review" as const, ...(note ? { note } : {}) }; },
  };
};

export function feederFacts(rows: SourceRow[]): StagedRow[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const r = reader(row);
    const get = (f: FeederField) => r.raw(f);
    const contentHash = hashCells(row.cells);
    const panel = clean(get("panel"));
    const skip = (why: string): StagedRow => ({ ...row, recordKey: null, contentHash, facts: { panel }, flags: [why], skip: why });
    if (!panel) return skip("no_panel_recorded");
    if (!row.cells.some((c) => c.field && c.field !== "panel" && clean(c.raw))) return skip("panel_name_only");

    const feeder = clean(get("feeder")), description = clean(get("description"));
    const base = feeder ? `${idKey(panel)}|${idKey(feeder)}` : `${idKey(panel)}||${idKey(description ?? "")}`;
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);

    const dest = classifyDescription(description);
    const cable = parseCable(get("cableType"), get("cableSize"));
    const prot = parseProtection(get("ratedCurrent"), get("overload"), get("shortCircuit"));
    const test = parseInsulation(get("testResult"), get("testValue"), get("testDate"));
    const flags = [...dest.flags, ...cable.flags, ...prot.flags, ...(test?.flags ?? []), ...(feeder ? [] : ["no_feeder_reference"]), ...(n > 1 ? ["repeated_feeder_reference"] : [])];
    const has = (...f: FeederField[]) => f.some((x) => clean(get(x)) !== null);
    const c = cable.value!, p = prot.value!;
    const prov = (map: Record<string, [FeederField, unknown]>): Prov => Object.fromEntries(Object.entries(map).filter(([, [f]]) => clean(get(f)) !== null).map(([k, [f, v]]) => [k, r.prov(f, v !== null && v !== undefined)]));
    const num = (f: FeederField) => positive(get(f));

    const cableDoc = has("cableType", "cableSize", "cableLength", "cableInstalled", "firedCable") ? {
      cableType: clean(get("cableType"))?.replace(/^-$/, "") || null, rawSize: get("cableSize") === null ? null : String(get("cableSize")),
      searchKey: [get("cableType"), get("cableSize")].map(clean).filter(Boolean).join(" ").toUpperCase(),
      ...c, lengthM: num("cableLength"), installedRecord: clean(get("cableInstalled")), fireRated: clean(get("firedCable")), flags: cable.flags,
      provenance: prov({ cableType: ["cableType", clean(get("cableType"))], conductorCount: ["cableSize", c.conductorCount], crossSectionMm2: ["cableSize", c.crossSectionMm2], peMm2: ["cableSize", c.crossSectionMm2], lengthM: ["cableLength", num("cableLength")], installedRecord: ["cableInstalled", 1], fireRated: ["firedCable", 1] }),
    } : null;
    const protection = has("ratedCurrent", "overload", "shortCircuit", "breakingCapacity", "tr", "tsd", "li", "icc", "groundProtection", "checked") ? {
      ...p, breakingCapacityKa: num("breakingCapacity"), trS: num("tr"), tsdS: num("tsd"), liA: num("li"), iccDownstreamKa: num("icc"),
      groundProtection: clean(get("groundProtection")), checkedText: clean(get("checked")), flags: prot.flags,
      provenance: prov({ ratedCurrentA: ["ratedCurrent", p.ratedCurrentA], poles: [/p$/i.test(clean(get("ratedCurrent")) ?? "") ? "ratedCurrent" : "overload", p.poles], deviceType: ["overload", p.deviceType], overloadSettingA: ["overload", p.overloadSettingA ?? p.deviceType ?? p.curve], shortCircuitSettingA: ["shortCircuit", p.shortCircuitSettingA], breakingCapacityKa: ["breakingCapacity", num("breakingCapacity")], trS: ["tr", num("tr")], tsdS: ["tsd", num("tsd")], liA: ["li", num("li")], iccDownstreamKa: ["icc", num("icc")], groundProtection: ["groundProtection", 1], checkedText: ["checked", 1] }),
    } : null;
    const raw = (f: FeederField) => { const v = get(f); return v instanceof Date ? v.toISOString().slice(0, 10) : v; };
    const testDoc = test ? {
      ...test.value!, rawResult: raw("testResult"), rawValue: raw("testValue"), rawDate: raw("testDate"), flags: test.flags,
      provenance: prov({ recordedResult: ["testResult", test.value!.recordedResult], resistanceMOhm: [has("testValue") ? "testValue" : "testResult", test.value!.resistanceMOhm], testDate: ["testDate", test.value!.testDate] }),
    } : null;
    return {
      ...row, recordKey: `circuit:${base}#${n}`, contentHash, flags: [...new Set(flags)],
      facts: {
        panel, circuit: {
          feederReference: feeder, feederTokens: feeder ? feederTokens(feeder) : [], destinationText: description, kind: dest.kind, loadKw: num("loadKw"),
          provenance: prov({ feederReference: ["feeder", feeder], destinationText: ["description", description], loadKw: ["loadKw", num("loadKw")] }),
        }, cable: cableDoc, protection, test: testDoc,
      },
    };
  });
}

export function registerFacts(rows: SourceRow[]): StagedRow[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const r = reader(row);
    const get = (f: string) => clean(r.raw(f));
    const id = get("panel")!;
    const n = (seen.get(idKey(id)) ?? 0) + 1; seen.set(idKey(id), n);
    const flags: string[] = n > 1 ? ["duplicate_name"] : [];
    const type = get("type"), code = get("locationCode"), description = get("description"), building = get("building"), place = get("place");
    const byType = categoryFromType(type);
    // The register types some main panels only as "Distribution panel" and says "main" in the description.
    const main = byType === "DP" && /\bmain distribution panel\b/i.test(description ?? ""), known = main ? "MDP" as const : byType;
    const kw = /\((\d+(?:[.,]\d+)?) kW\)/.exec(description ?? "");
    const volt = /\b(400\/230 V)\b/.exec(description ?? "");
    const parsed = parseLocationCode(code);
    const nowhere = !code && (!place || /not known|not shown|not on plans|not documented|^possible/i.test(place));
    if (code && !parsed) flags.push("undecoded_location_code");
    if (parsed?.uncertain.length) flags.push("incomplete_location_code");
    if (nowhere) flags.push("unknown_location");
    if (/^possible/i.test(place ?? "")) flags.push("location_is_a_guess");
    const level = /^Level (-?\d+(?:\.\d+)?)\b/.exec(place ?? "");
    return {
      ...row, recordKey: `equipment:${idKey(id)}#${n}`, contentHash: hashCells(row.cells), flags,
      facts: {
        equipmentId: id, key: idKey(id), looseKey: looseKey(id), description, documentedType: type, category: known ?? categoryFromId(id),
        ratedPowerKw: kw ? Number(kw[1]!.replace(",", ".")) : null, voltage: volt?.[1] ?? null,
        checklist: ["installed", "permanentConnection", "switchedOn"].some((f) => get(f)) ? { installed: get("installed"), permanentConnection: get("permanentConnection"), switchedOn: get("switchedOn") } : null,
        provenance: Object.fromEntries([["description", "description", description], ["documentedType", "type", type], ["category", main ? "description" : "type", known], ["ratedPowerKw", "description", kw], ["voltage", "description", volt], ["locationId", "locationCode", parsed]]
          .filter(([k, f, v]) => get(f as string) && (v || !["ratedPowerKw", "voltage"].includes(k as string))).map(([k, f, v]) => [k, r.prov(f as string, !!v)])),
        location: nowhere ? null : {
          key: [code ?? "", building ?? "", place ?? ""].map(idKey).join("|"), code, building: parsed?.building ?? null, buildingName: parsed?.buildingName ?? building, zone: parsed?.zone ?? null,
          levelM: parsed?.levelM ?? (level ? Number(level[1]) : null), room: parsed?.room ?? null, roomName: parsed?.roomName ?? null, description: place,
          uncertain: parsed?.uncertain ?? (code ? ["Location code does not follow the known convention"] : ["No location code recorded"]),
        },
      },
    };
  });
}
