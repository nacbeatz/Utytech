import { CORRIDOR, inCorridor, PLACEMENTS, WALLS, type Placement, type RoomPlace, type Wall } from "@utilitytech/shared/types";

export interface MapItem { _id: string; equipmentId: string; description: string | null; category: string; verified: boolean; building: string | null; zone: string | null; levelM: number | null; room: string | null; place: string | null; /** The documents say "Roof", without a height. */ roof?: boolean; wall: Placement | null; position: number | null; roomId: string | null; revision: number }
export interface MapRoom { _id: string; name: string; building: string; buildingName: string; zone: string | null; levelM: number; wall: RoomPlace; revision: number }
export interface SiteMap { rooms: MapRoom[]; buildings: { code: string | null; name: string; zones: string[]; levels: number[] }[]; items: MapItem[]; missing: number }
export interface Spot { building: string; zone?: string; level?: string }

/** "none" in the address stands for a zone or level the documents do not state. */
export const key = (v: string | number | null) => v === null ? "none" : v === ROOF ? "roof" : String(v);
/** The roof is above every level. Its height is not recorded, so it has no number; the picture draws it a little above the highest floor. */
export const ROOF = Infinity;
const ROOF_ABOVE = 3.5;
export const levelOf = (i: Pick<MapItem, "levelM" | "roof">) => i.levelM ?? (i.roof ? ROOF : null);
/** The levels of a building, highest first. The roof is one of them once something is recorded there. */
export const levelsOf = (b: SiteMap["buildings"][number], items: MapItem[]) => items.some((i) => i.building === b.code && levelOf(i) === ROOF) ? [ROOF, ...b.levels] : b.levels;
/** The level in an address: a number, or "roof". */
export const levelFrom = (k: string) => k === "roof" ? ROOF : Number(k);

/** What stands in a zone, in the site owner's words (29/12/2026): the furnace is in A1 and the IS machines are in A2-1; the Cold End, A2-2, starts at the second bridge counted from the warehouse, so the third from the Batch house. Said of F10 only. */
const USE: Record<string, string> = { "F10|A1": "Furnace", "F10|A2-1": "IS Machine", "F10|A2-2": "Cold End", "BRG|B1": "First bridge", "BRG|B2": "Second bridge", "BRG|B3": "Third bridge", "BRG|B4": "Fourth bridge" };
/** The bridges are listed like a building, but have no outer walls: each stands alone between F10 and Utility. */
export const BRIDGES = "BRG";
/** span: from its left to its right end, measured from the middle of its zone. Without it the tower is a square. */
export interface Tower { name: string; top: number; span?: [number, number] }
export const zoneUse = (building: string | null, zone: string | null) => USE[`${building}|${zone}`] ?? null;
/** "A2-2, Cold End", or the zone alone. */
export const zoneTitle = (building: string | null, zone: string) => [zone, zoneUse(building, zone)].filter(Boolean).join(", ");
/** A2 has parts when A2-1 or A2-2 is a zone too. */
export const hasParts = (zone: string | null, zones: string[]) => zone !== null && zones.some((z) => z.startsWith(`${zone}-`));

export interface Cell { id: string; building: string; name: string; zone: string | null; level: number; /** The height at which it is drawn. */ y: number; x: number; z: number; w: number; d: number; items: MapItem[]; rooms: MapRoom[]; /** A zone with two parts, for what is recorded without its part. It lies over both, so it has no floor of its own. */ whole: boolean; /** Something in the middle that rises through the levels above. */ tower?: Tower; /** Where the corridor runs and which part of the back wall has panels, measured from the middle of the zone, when the site owner said so. */ ways?: Ways }
export interface Ways { corridor?: number; back?: [number, number]; /** The right wall runs from corner to corner, and the front and back walls end at what stands along it. */ right?: boolean }
export interface Block { code: string; name: string; /** The main hall, without a part that lies beside it. */ min: [number, number, number]; max: [number, number, number]; zones: { name: string; z: number; label: [number, number] }[]; levels: number[]; /** The height at which a level is drawn. */ y: (level: number) => number }
export interface Landmark extends Rect { name: string; short: string }
export interface Site { cells: Cell[]; blocks: Block[]; undrawn: number; unplaced: string[]; landmarks: Landmark[]; links: Rect[]; paved: Rect[]; roundabout: { x: number; z: number } | null; /** The truck parking behind the Guard house. */ parking: Rect | null; conveyor: { from: [number, number, number]; to: [number, number, number] } | null }

/**
 * "Site Mobilisation Plan" (12/03/2025), a drawing to scale. Corners are [left, top, right, bottom] on the sheet, in units of 1/1415 of its width: left is the road and round-about, top the Batch house, bottom the warehouse.
 * One unit is 0.452 m: five areas printed on the plan (180, 300, 375, 486 and 800 m²) agree within 1%. So F10 is about 65 x 216 m and Utility 26 x 155 m.
 * The picture draws the ground at 55% of that, so that the levels stay easy to tell apart. Heights are therefore 1.8 times too large next to lengths.
 * Not named on the plan, placed from the site owner's words (29/12/2026): the Guard house (the gatehouse at the truck entrance behind the warehouse) and the Distribution building (two small houses in the corner at the Batch house). The Y zones meet in the middle of the crosses in the corridor.
 */
type Corners = [number, number, number, number];
export const REAL = 0.452;
const DRAWN = 14 / 56.6, ORIGIN = [504.8, 443.9] as const;
const hall = (x0: number, x1: number, a4: [number, number]): Record<string, Corners> => ({ A1: [x0, 443.9, x1, 649.6], A2: [x0, 649.6, x1, 838.9], "A2-1": [x0, 649.6, x1, 744.3], "A2-2": [x0, 744.3, x1, 838.9], A3: [x0, 838.9, x1, 921.5], A4: [a4[0], 838.9, a4[1], 921.5] });
const PLAN: Record<string, Record<string, Corners>> = {
  // A4 is one area on the plan, between the two A3 areas. Each furnace building keeps its own records, so each gets the half on its side.
  F20: hall(527.6, 670.5, [476.4, 527.6]), F10: hall(282.3, 425.2, [425.2, 476.4]),
  // Site owner (31/12/2026): Utility starts on the same line as the furnace buildings. The plan draws a passage across its first 4 m.
  UTB: { Y1: [448.2, 443.9, 504.8, 549.5], Y2: [448.2, 549.5, 504.8, 627], Y3: [448.2, 627, 504.8, 691], Y4: [448.2, 691, 504.8, 803.2] },
  BAH: { none: [460.9, 187.9, 491.9, 299.2] }, DSB: { none: [178, 141.5, 190, 233.5] }, GUH: { none: [281.4, 1488.8, 310.1, 1585.4] },
  AWH: { none: [315, 922.3, 648, 1167.5] },
  // The four passages on the plan. The first is where Y1 and A1 start.
  BRG: { B1: [425.2, 444.1, 448.2, 460.7], B2: [425.2, 539.9, 448.2, 552.2], B3: [425.2, 635.2, 448.2, 647.7], B4: [425.2, 746.7, 448.2, 759] },
};
/**
 * Site owner (02/01/2027), all at +9.0: the second bridge leads into the corridor of Y2, with the mould workshop on its left. The zones meet at that bridge on the plan, so on this level Y2 starts earlier. So does Y3, for the Maintenance workshop on the left of its corridor at the third bridge. How long the workshops are, is an estimate.
 * In F10 the IS machines are between the second and the third bridge, so A2 starts where the furnace ends. On the ground floor A1 goes on to the third bridge, as on the plan: MCC6 and MCC7 stand there.
 */
const FURNACE_END = 572, COLD_END = PLAN.BRG!.B3![1];
const AT_LEVEL: Record<string, Corners> = { ...Object.fromEntries([5.5, 9].flatMap((l) => ([["A1", 443.9, FURNACE_END], ["A2", FURNACE_END, 838.9], ["A2-1", FURNACE_END, COLD_END], ["A2-2", COLD_END, 838.9]] as const).map(([z, from, to]): [string, Corners] => [`F10|${z}|${l}`, [282.3, from, 425.2, to]]))),
  "UTB|Y1|9": [448.2, 443.9, 504.8, 500], "UTB|Y2|9": [448.2, 500, 504.8, 590], "UTB|Y3|9": [448.2, 590, 504.8, 691] };
const B2 = PLAN.BRG!.B2!, B3 = PLAN.BRG!.B3!, /** The third bridge leads into the corridor of the Maintenance workshop, in Y3. */ CORRIDORS: Record<string, number> = { "UTB|Y2|9": (B2[1] + B2[3]) / 2, "UTB|Y3|9": (B3[1] + B3[3]) / 2 };
/** Site owner (02/01/2027): all panels on the back wall of A1 on the ground floor are between the second and the third bridge. */
const BACK: Record<string, [number, number]> = { "F10|A1|0": [B2[3], B3[1]] };
/** Site owner (02/01/2027): the MCC room takes the whole length of the right wall. */
const WHOLE_RIGHT = new Set(["BAH|none|12"]);
/** Site owner: the furnace goes up to level +9 (29/12/2026). It is a rectangle along A1, and the second bridge is towards its end (02/01/2027). Where it starts and ends on the plan is an estimate. It is no equipment of its own in the documents. */
const TOWERS: Record<string, { name: string; top: number; ends: [number, number] }> = { "F10|A1|0": { name: "Furnace", top: 9, ends: [458, FURNACE_END] } };
export const towerAt = (building: string | null, zone: string | null, level: number): Tower | undefined => TOWERS[`${building}|${key(zone)}|${level}`];
/** On the plan, but without equipment in the documents. */
const LANDMARKS: [string, string, Corners][] = [["WH", "Automated warehouse", PLAN.AWH!.none!], ["FS2", "Filtration systems 2", [587.3, 332.6, 669.3, 443.3]], ["FS1", "Filtration systems 1", [281, 332.4, 362.9, 443.1]], ["CT2", "Cullet tower 2", [529.6, 366.9, 564.1, 443.9]], ["CT1", "Cullet tower 1", [388.7, 366.9, 423.2, 443.9]], ["CS2", "Cullet storage area 2", [597.4, 177.8, 664.1, 291.9]], ["CS1", "Cullet storage area 1", [287.9, 155.6, 355.2, 291.7]], ["UG", "Underground gallery", [543, 292, 551, 366.9]], ["UG", "Underground gallery", [402, 292, 410, 366.9]]];
/** The passages between the halls, the one to the Batch house, the wide end of the Batch house, and the rest of the underground galleries. */
const LINKS: Corners[] = [...[[444.1, 460.7], [539.9, 552.2], [635.2, 647.7], [746.7, 759]].flatMap(([a, b]): Corners[] => [[425.2, a!, 448.2, b!], [504.8, a!, 527.6, b!]]), [461.3, 299.2, 491.5, 356.2], [469.3, 356.2, 483.5, 443.9], [420.6, 164.7, 532.2, 187.9], [355.2, 292, 402, 300], [551, 292, 597.4, 300]];
/** The street, the way in, the paved field beside the gate, the ring road, and the truck entrance with its parking. */
const PAVED: Corners[] = [[256, 135, 277, 1000], [92, 90, 140, 1800], [140, 862, 256, 896], [152, 697, 256, 835], [272, 1000, 293, 1371], [674, 135, 695, 1371], [272, 1371, 695, 1394], [285, 113, 690, 135], [140, 1515, 281, 1558], [207, 1590, 312, 1764]];
const PARKING = PAVED.length - 1, ROUNDABOUT = [115, 880] as const;
const px = (x: number) => (ORIGIN[0] - x) * DRAWN, pz = (y: number) => (ORIGIN[1] - y) * DRAWN;
const rect = ([x0, y0, x1, y1]: Corners): Rect => ({ x: px((x0 + x1) / 2), z: pz((y0 + y1) / 2), w: (x1 - x0) * DRAWN, d: (y1 - y0) * DRAWN });

/** The numbered places on "Grondplan gelijkvloers" (06/11/2026), with their place on that sheet. It covers Utility, and A1 and A2 of F10. */
const PLACES: [string, string, number, number][] = [["F10", "Entrance employees", 1124, 1084], ["F10", "Locker room 1: ladies", 1284, 942], ["F10", "Locker room 2: men", 1284, 819], ["F10", "Locker room 3: men", 1284, 664], ["F10", "Locker room 4: men", 1284, 541], ["F10", "Entrance offices, visitors and canteen", 1500, 1084], ["F10", "Time clock Offices & Utilities", 1525, 967], ["F10", "Entrance time clock 1 Quality-Cold End (2nd floor)", 1566, 880], ["F10", "Entrance time clock 2 Quality-Cold End (2nd floor)", 1566, 599], ["F10", "Entrance time clock 1 B&F & Production (2nd floor)", 407, 1051], ["UTB", "Entrance time clock 1 Utility Building (2nd floor)", 633, 247], ["UTB", "Entrance time clock 2 Utility Building (2nd floor)", 1307, 255], ["F10", "Smoking area: the only place where smoking is allowed", 1124, 362], ["F10", "Education room", 1658, 780], ["F10", "Canteen", 1682, 930], ["F10", "Entrance First Aid / Company Doctor", 1883, 1075]];
export interface Place { n: number; building: string; name: string; x: number; z: number }
export const places: Place[] = PLACES.map(([building, name, x, y], i) => ({ n: i + 1, building, name, x: px(building === "UTB" ? 448.2 + (298 - y) / 4.735 : 282.3 + (1078 - y) / 4.69), z: pz(443.9 + (x - 115) / 4.69) }));
/** The size of a square that has no place on the plan. */
export const ZONE = { width: 14, depth: 13 };
const GAP = 4;
/** alone: the only building that is drawn. Its square for "no zone given" can then stand right behind it. */
export function siteLayout(map: SiteMap, alone?: string): Site {
  const cells: Cell[] = [], blocks: Block[] = [], unplaced: string[] = [], drawn = map.buildings.filter((b) => b.levels.length), onPlan = drawn.some((b) => PLAN[b.code ?? ""]);
  for (const b of drawn) {
    const own = map.items.filter((i) => i.building === b.code), levels = levelsOf(b, own), y = (l: number) => l === ROOF ? Math.max(...b.levels) + ROOF_ABOVE : l, code = key(b.code), plan = PLAN[code], aside: Rect[] = [];
    const zones: (string | null)[] = [...b.zones, ...(!b.zones.length || own.some((i) => i.zone === null && levelOf(i) !== null) ? [null] : [])];
    // Buildings that are not on the plan wait beyond the street. What has no known zone stands apart behind the warehouse, because it is not a place in the building.
    const base = plan ? rect(Object.values(plan)[0]!) : { x: px(60) + ZONE.width / 2, z: -unplaced.length * 40, w: ZONE.width, d: ZONE.depth }, end = plan ? (alone === code ? Math.min(...Object.values(plan).map((c) => pz(c[3]))) : pz(1167.5)) - GAP : base.z + ZONE.depth / 2;
    if (!plan) unplaced.push(b.name);
    const places = zones.map((zone) => { const at = plan?.[key(zone)]; if (at) return { zone, r: rect(at), known: true }; const r = { x: base.x, z: end - (aside.length + 0.5) * ZONE.depth, w: ZONE.width, d: ZONE.depth }; aside.push(r); return { zone, r, known: false }; });
    for (const { zone, r: ground } of places) for (const level of levels) {
      const id = `${code}|${key(zone)}|${level}`, other = AT_LEVEL[id], r = other ? rect(other) : ground, from = (y: number) => pz(y) - r.z, t = TOWERS[id], run = BACK[id], way = CORRIDORS[id];
      const cell: Cell = { id, building: code, name: b.name, zone, level, y: y(level), ...r, items: own.filter((e) => e.zone === zone && levelOf(e) === level), rooms: map.rooms.filter((m) => m.building === b.code && m.zone === zone && m.levelM === level), whole: hasParts(zone, b.zones), tower: t && { name: t.name, top: t.top, span: [from(t.ends[0]), from(t.ends[1])] }, ways: { ...(way !== undefined && { corridor: from(way) }), ...(run && { back: [from(run[0]), from(run[1])] }), ...(WHOLE_RIGHT.has(id) && { right: true }) } };
      if (!cell.whole || cell.items.length || cell.rooms.length) cells.push(cell);
    }
    const known = places.filter((p) => p.known), main = (known.length ? known : places).filter((p, _, all) => p.r.x === all[0]!.r.x);
    blocks.push({ code, name: b.name, min: [main[0]!.r.x - main[0]!.r.w / 2, Math.min(...b.levels), Math.min(...main.map((p) => p.r.z - p.r.d / 2))], max: [main[0]!.r.x + main[0]!.r.w / 2, Math.max(...levels.map(y)) + 2.5, Math.max(...main.map((p) => p.r.z + p.r.d / 2))], levels, y,
      /* The name of a zone stands beside the highest floor on which something is recorded. */ zones: b.zones.length ? places.map(({ zone, r, known }) => ({ zone, r, known, at: AT_LEVEL[`${code}|${key(zone)}|${levels.find((l) => own.some((i) => i.zone === zone && levelOf(i) === l))}`] })).map(({ zone, r, known, at }) => ({ name: zone ?? "Zone ?", z: at ? rect(at).z : r.z, label: !known || main.some((p) => p.r === r) ? [r.x + r.w / 2 + 2.5, at ? rect(at).z : r.z] : [r.x, r.z - r.d / 2 - 2.5] })) : [] });
  }
  const bah = blocks.find((b) => b.code === "BAH"), utb = blocks.find((b) => b.code === "UTB");
  return {
    cells, blocks, unplaced, undrawn: map.items.filter((i) => levelOf(i) === null).length,
    landmarks: onPlan ? LANDMARKS.filter(([short]) => short !== "WH" || !blocks.some((b) => b.code === "AWH")).map(([short, name, c]) => ({ short, name, ...rect(c) })) : [], links: onPlan ? LINKS.map(rect) : [], paved: onPlan ? PAVED.map(rect) : [], roundabout: onPlan ? { x: px(ROUNDABOUT[0]), z: pz(ROUNDABOUT[1]) } : null, parking: onPlan ? rect(PAVED[PARKING]!) : null,
    conveyor: bah && utb ? { from: [(bah.min[0] + bah.max[0]) / 2, 1, bah.min[2]], to: [(utb.min[0] + utb.max[0]) / 2, utb.max[1] - 2.5, utb.max[2]] } : null,
  };
}
/** The floors that get a button, lowest first: those of the chosen buildings, or those the zoned buildings share. */
export const floorsOf = (blocks: Block[], chosen: Block[] = []) => [...new Set((chosen.length ? chosen : blocks.filter((b) => b.zones.length)).flatMap((b) => b.levels))].sort((a, b) => a - b);
/** The short names, for phones. F10, BH and CT are the site owner's (29/12/2026); UT is how the panels of Utility start; DSB and GUH are the codes in the documents. */
const SHORT: Record<string, string> = { UTB: "UT", BAH: "BH", DSB: "DSB", GUH: "GUH", AWH: "WH", BRG: "BR" };
export const shortName = (b: Pick<Block, "code" | "name">) => SHORT[b.code] ?? (/^F\d+$/.test(b.code) ? b.code : b.name.replace(/\s*\(.*\)$/, "").replace(/ building$/, ""));
/** Middle of the box and its size along x and z. */
export interface Rect { x: number; z: number; w: number; d: number }
export interface Box extends Rect { h: number }
/** Places for n boxes in the middle of a floor or room. The order is that of the list; nobody recorded where they stand. */
export function boxes(n: number, width = ZONE.width, depth = ZONE.depth): Box[] {
  const cols = Math.max(3, Math.ceil(Math.sqrt(n * width / depth))), rows = Math.ceil(n / cols), pitch = Math.min(2.6, (width - Math.min(1, width * 0.15)) / cols, (depth - Math.min(1, depth * 0.15)) / rows);
  return Array.from({ length: n }, (_, i) => ({ x: (i % cols - (Math.min(cols, n) - 1) / 2) * pitch, z: (Math.floor(i / cols) - (rows - 1) / 2) * pitch, w: pitch * 0.8, d: pitch * 0.4, h: pitch * 0.75 }));
}
/** The front wall faces the road (+x). Seen from there the Batch house end (+z) is left and the warehouse end right. */
export const OUTWARD: Record<RoomPlace, [number, number]> = { middle: [0, 0], behind: [0, 0], front: [1, 0], back: [-1, 0], left: [0, 1], right: [0, -1], corridor_left: [0, 1], corridor_right: [0, -1], corridor_front: [0, 0], corridor_center: [0, 0], corridor_back: [0, 0] };
/** The way from left to right along a wall, for someone inside who faces it. In the corridor: along a side for someone facing that side, elsewhere for someone who comes from the entrance. */
export const RIGHTWARD: Record<Placement, [number, number]> = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0], corridor_left: [-1, 0], corridor_right: [1, 0], corridor_front: [0, -1], corridor_center: [0, -1], corridor_back: [0, -1] };
/** By wall or part of the corridor, then from left to right, then by name. */
export const byPlace = (a: Pick<MapItem, "wall" | "position" | "equipmentId">, b: typeof a) => (a.wall ? PLACEMENTS.indexOf(a.wall) : 9) - (b.wall ? PLACEMENTS.indexOf(b.wall) : 9) || (a.position ?? 99) - (b.position ?? 99) || a.equipmentId.localeCompare(b.equipmentId, undefined, { numeric: true });

type Standing = Pick<MapItem, "wall" | "position">;
/** Leaves a gap around, less in a very small space. */
const shrink = (r: Rect, gap: number): Rect => { const by = Math.min(gap, Math.min(r.w, r.d) * 0.2); return { ...r, w: r.w - by, d: r.d - by }; };
/** A strip cut into n equal pieces from left to right. */
const split = (r: Rect, [rx, rz]: [number, number], n: number): Rect[] => Array.from({ length: n }, (_, i) => { const t = (i - (n - 1) / 2) * (rx ? r.w : r.d) / n; return { x: r.x + rx * t, z: r.z + rz * t, w: rx ? r.w / n : r.w, d: rx ? r.d : r.d / n }; });
/** The width of the way through the corridor. */
const walk = (need: Record<Placement, number>) => Math.max(2.4, need.corridor_front, need.corridor_center, need.corridor_back);
interface Floor { at: Record<Placement, Rect>; corridor: Rect | null; rest: Rect[] }
/**
 * Divides a space. need: how deep the strip for each place has to be, 0 when nothing stands there. The left and right walls end where the front and back ones begin, so nothing meets in a corner.
 * The corridor runs from the front to the back, through the middle unless its place is known. Its real width is not recorded.
 */
function divide(r: Rect, need: Record<Placement, number>, loose: boolean, way?: number, wholeRight = false): Floor {
  const { front, back, left, right } = need, m: Rect = { x: r.x + (back - front) / 2, z: r.z + (right - left) / 2, w: r.w - front - back, d: r.d - left - right };
  const wall = (w: Wall): Rect => { const [ox, oz] = OUTWARD[w]; if (wholeRight && w !== "left") return w === "right" ? { x: r.x, z: r.z - (r.d - right) / 2, w: r.w, d: right } : { x: r.x + ox * (r.w - need[w]) / 2, z: r.z + right / 2, w: need[w], d: r.d - right }; return { x: ox ? r.x + ox * (r.w - need[w]) / 2 : m.x, z: r.z + oz * (r.d - need[w]) / 2, w: ox ? need[w] : m.w, d: ox ? r.d : need[w] }; };
  const used = CORRIDOR.some((c) => need[c]), wide = walk(need), total = need.corridor_left + wide + need.corridor_right, scale = used ? Math.min(1, m.d * (loose ? 0.6 : 0.95) / total) : 0;
  const d = total * scale, l = need.corridor_left * scale, rr = need.corridor_right * scale, c: Rect = { ...m, z: way === undefined ? m.z : way - (rr - l) / 2, d }, middle: Rect = { ...c, z: c.z + (rr - l) / 2, d: d - l - rr }, third = (n: number): Rect => ({ ...middle, x: middle.x + n * m.w / 3, w: m.w / 3 }), beside = (s: number): Rect => { const end = m.z + s * m.d / 2, edge = c.z + s * d / 2; return { ...m, z: (end + edge) / 2, d: Math.max(0, s * (end - edge)) }; };
  return {
    at: { front: wall("front"), back: wall("back"), left: wall("left"), right: wall("right"), corridor_front: third(1), corridor_center: third(0), corridor_back: third(-1), corridor_left: { ...c, z: c.z + (d - l) / 2, d: l }, corridor_right: { ...c, z: c.z - (d - rr) / 2, d: rr } },
    corridor: used ? c : null, rest: used ? [1, -1].map(beside).filter((b, _, all) => way === undefined || b.d > 1 || all.every((o) => o.d <= 1)) : [m],
  };
}
/** The number of each panel in its row, from 0. Those without a number follow the numbered ones. */
function row(items: Standing[], own: number[]) {
  const slots = new Map<number, number>(); let next = 0;
  for (const n of [...own].sort((a, b) => (items[a]!.position ?? 99) - (items[b]!.position ?? 99))) { next = Math.max(next, (items[n]!.position ?? 0) - 1); slots.set(n, next++); }
  return { slots, length: next };
}
/** Panels in a row, each with its long side along the wall. A few keep a normal size in the middle, instead of filling it. */
function line(r: Rect, place: Placement, items: Standing[], own: number[], out: Box[]) {
  // On a long wall the numbered ones start at its left end, and those without a number stay in the middle.
  const numbered = own.filter((n) => items[n]!.position), loose = own.filter((n) => !items[n]!.position), [ax, az] = RIGHTWARD[place], size = ax ? r.w : r.d, taken = row(items, numbered).length * 2.6;
  if (!inCorridor(place) && numbered.length && loose.length && taken + loose.length * 1.3 <= size / 2) {
    const by = (taken - size) / 2; line({ ...r, x: r.x + ax * by, z: r.z + az * by, ...(ax ? { w: taken } : { d: taken }) }, place, items, numbered, out); line(r, place, items, loose, out); return;
  }
  const { slots, length } = row(items, own), [ox, oz] = OUTWARD[place], [rx, rz] = RIGHTWARD[place], thick = rx ? r.d : r.w, pitch = Math.min(2.6, (rx ? r.w : r.d) / length), long = pitch * 0.84, short = Math.min(long * 0.45, thick * 0.8), back = (thick - short) / 2;
  for (const [n, slot] of slots) { const t = (slot - (length - 1) / 2) * pitch; out[n] = { x: r.x + rx * t + ox * back, z: r.z + rz * t + oz * back, w: rx ? long : short, d: rx ? short : long, h: Math.min(2, long) }; }
}
/** Panels nobody gave a place stand in what is left of the floor. */
function scatter(rest: Rect[], own: number[], out: Box[]) {
  const each = Math.ceil(own.length / rest.length);
  rest.forEach((r, k) => { const part = own.slice(k * each, (k + 1) * each); boxes(part.length, r.w, r.d).forEach((b, i) => { out[part[i]!] = { ...b, x: r.x + b.x, z: r.z + b.z }; }); });
}
const needs = (f: (p: Placement) => number) => Object.fromEntries(PLACEMENTS.map((p) => [p, f(p)])) as Record<Placement, number>;
/** A row across the corridor needs width for its panels; along a wall or side it needs their depth only. */
const depthOf = (p: Placement, items: Standing[], own: number[], thick: number) => !own.length ? 0 : RIGHTWARD[p][1] && !OUTWARD[p][0] ? Math.max(2.4, row(items, own).length * 0.9) : thick;
/** Panels in one space: each with its long side against its wall or along the corridor, numbered ones at their number. Those without a place stand in the middle. */
export function stand(r: Rect, items: Standing[]): Box[] {
  const out: Box[] = [], of = (p: Placement | null) => items.flatMap((i, n) => i.wall === p ? [n] : []), thick = Math.min(1.1, Math.min(r.w, r.d) * 0.28), floor = divide(r, needs((p) => depthOf(p, items, of(p), thick)), of(null).length > 0);
  for (const p of PLACEMENTS) if (of(p).length) line(floor.at[p], p, items, of(p), out);
  scatter(floor.rest, of(null), out);
  return out;
}
const ROOM_DEPTH = 4.4, CORRIDOR_ROOM = 3.2;
/** A room along a wall gets deep enough for the panels on its two short walls to keep a normal size, as long as it takes no more than 30% of the zone. */
function roomDepth(wall: Wall, rooms: MapRoom[], items: (Standing & { roomId: string | null })[], across: number) {
  const ends: Placement[] = OUTWARD[wall][0] ? ["left", "right"] : ["front", "back"], longest = Math.max(0, ...rooms.flatMap((r) => ends.map((p) => row(items, items.flatMap((i, n) => i.roomId === r._id && i.wall === p ? [n] : [])).length)));
  return Math.max(ROOM_DEPTH, Math.min(longest * 2.6 + 0.6, across * 0.3));
}
/** One zone on one level: its rooms along their walls or in the corridor, and a box for every item, in list order. Places are measured from the middle of the zone. */
export function furnish({ items, rooms, tower, ways, w = ZONE.width, d = ZONE.depth }: { tower?: Tower; ways?: Ways; items: (Standing & { roomId: string | null })[]; rooms: MapRoom[]; w?: number; d?: number }): { boxes: Box[]; rooms: (Rect & { room: MapRoom })[]; corridor: Rect | null; tower: Rect | null } {
  const area: Rect = { x: 0, z: 0, w: w - 0.6, d: d - 0.6 }, out: Box[] = [], drawn: (Rect & { room: MapRoom })[] = [], of = (p: RoomPlace) => rooms.filter((r) => r.wall === p).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const outside = items.flatMap((i, n) => rooms.some((r) => r._id === i.roomId) ? [] : [n]), here = (p: Placement | null) => outside.filter((n) => items[n]!.wall === p);
  const need = needs((p) => Math.max(of(p).length ? inCorridor(p) ? CORRIDOR_ROOM : roomDepth(p, of(p), items, OUTWARD[p][0] ? area.w : area.d) : 0, depthOf(p, items, here(p), 1.1)));
  // A room on the left of a corridor whose place is known reaches up to it.
  if (ways?.corridor !== undefined && of("left").length && CORRIDOR.some((p) => need[p])) need.left = Math.max(need.left, area.d / 2 - (ways.corridor + need.corridor_left + walk(need) / 2));
  const floor = divide(area, need, here(null).length > 0, ways?.corridor, ways?.right);
  if (ways?.back && !of("back").length) { const b = floor.at.back, [left, right] = ways.back; floor.at.back = { ...b, z: (left + right) / 2, d: left - right }; }
  for (const p of PLACEMENTS) {
    // Panels on the same wall outside the rooms get a piece of their own, after the rooms.
    const own = of(p), panels = here(p), parts = split(floor.at[p], RIGHTWARD[p], own.length + (panels.length ? 1 : 0)).map((r) => own.length ? shrink(r, 0.25) : r);
    own.forEach((room, i) => { const r = parts[i]!, inside = items.flatMap((e, n) => e.roomId === room._id ? [n] : []); drawn.push({ ...r, room }); stand(shrink(r, 0.2), inside.map((n) => items[n]!)).forEach((b, k) => { out[inside[k]!] = b; }); });
    if (panels.length) line(parts[own.length]!, p, items, panels, out);
  }
  // Rooms in the middle are square, and so is what rises there unless its ends are known. They stand in a row from the front to the back. Panels without a place then stand before and behind them. Their real size is not recorded.
  const small = tower ? of("behind") : [], free: (MapRoom | null)[] = tower ? of("middle") : [...of("middle"), ...of("behind")], nth = small.length ? free.length : Math.floor(free.length / 2); if (tower) free.splice(nth, 0, null);
  const place = (room: MapRoom, at: Rect) => { const inside = items.flatMap((e, n) => e.roomId === room._id ? [n] : []); drawn.push({ ...at, room }); stand(shrink(at, 0.2), inside.map((n) => items[n]!)).forEach((b, k) => { out[inside[k]!] = b; }); };
  // The tower keeps enough floor behind it for a small room and a way past it.
  const [middle, ...others] = floor.rest as [Rect, ...Rect[]], side = free.length ? Math.min(middle.d * 0.6, middle.w * 0.6 / free.length, small.length ? (middle.w - 1.6) / (free.length + 0.7) : Infinity) : 0, beside = (middle.w - side * free.length) / 2, row = split({ ...middle, w: side * free.length, d: side }, [-1, 0], free.length);
  row.forEach((r, i) => { const room = free[i]; if (room) place(room, shrink(r, 0.25)); });
  const square = tower ? shrink(row[nth]!, side * 0.15) : null, top = Math.min(tower?.span?.[0] ?? 0, middle.z + middle.d / 2), bottom = Math.max(tower?.span?.[1] ?? 0, middle.z - middle.d / 2), core = square && tower?.span ? { ...square, z: (top + bottom) / 2, d: top - bottom } : square, strips = free.length ? [1, -1].map((s): Rect => ({ ...middle, x: middle.x + s * (middle.w - beside) / 2, w: beside })) : [middle];
  if (core && small.length) {
    // Half as long and half as wide as the tower, so a quarter of it: the site owner's words. The first one ends where the right side of the tower does.
    const end = core.z - core.d / 2, left = middle.z + middle.d / 2, each = Math.min(core.d / 2, (left - end) / small.length), deep = core.w / 2, past = end + each * small.length + 0.4;
    small.forEach((room, k) => place(room, { x: core.x - core.w / 2 - 0.4 - deep / 2, z: end + each * (k + 0.5), w: deep, d: each - (k ? 0.25 : 0) }));
    strips.pop(); if (left - past > 1) strips.push({ ...middle, x: middle.x - (middle.w - beside) / 2, w: beside, z: (left + past) / 2, d: left - past });
  }
  scatter([...strips, ...others], here(null), out);
  return { boxes: out, rooms: drawn, corridor: floor.corridor, tower: core };
}
