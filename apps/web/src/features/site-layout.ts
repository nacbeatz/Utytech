import { CORRIDOR, PLACEMENTS, WALLS, type Placement, type Wall } from "@utilitytech/shared/types";

export interface MapItem { _id: string; equipmentId: string; description: string | null; category: string; verified: boolean; building: string | null; zone: string | null; levelM: number | null; room: string | null; place: string | null; wall: Placement | null; position: number | null; roomId: string | null; revision: number }
export interface MapRoom { _id: string; name: string; building: string; buildingName: string; zone: string | null; levelM: number; wall: Placement; revision: number }
export interface SiteMap { rooms: MapRoom[]; buildings: { code: string | null; name: string; zones: string[]; levels: number[] }[]; items: MapItem[]; missing: number }
export interface Spot { building: string; zone?: string; level?: string }

/** "none" in the address stands for a zone or level the documents do not state. */
export const key = (v: string | number | null) => v === null ? "none" : String(v);

export interface Cell { id: string; building: string; name: string; zone: string | null; level: number; x: number; z: number; w: number; d: number; items: MapItem[]; rooms: MapRoom[] }
export interface Block { code: string; name: string; /** The main hall, without a part that lies beside it. */ min: [number, number, number]; max: [number, number, number]; zones: { name: string; z: number; label: [number, number] }[]; levels: number[] }
export interface Landmark extends Rect { name: string; short: string }
export interface Site { cells: Cell[]; blocks: Block[]; undrawn: number; unplaced: string[]; landmarks: Landmark[]; links: Rect[]; paved: Rect[]; roundabout: { x: number; z: number } | null; conveyor: { from: [number, number, number]; to: [number, number, number] } | null }

/**
 * The site plan that the site owner photographed and shared (28/12/2026), straightened. Corners are [left, top, right, bottom] as measured on it: left is the F20 side, right the round-about, top the A3/A4 end, bottom the Batch house.
 * The photo shows no scale. Shapes and proportions follow the plan; metres are an estimate, chosen so that Utility is as wide as before.
 * The owner added (29/12/2026): the Y zones lie between the crosses in the corridor of Utility, the Distribution building is the two houses in the front corner, and the Guard house stands behind the A3/A4 end with the truck parking behind it. That part is off the plan, so its distances are estimates. The far side of F20 is under tape and taken as wide as F10.
 */
type Corners = [number, number, number, number];
const METRE = 0.11, ORIGIN = [530, 1135] as const;
const hall = (x0: number, x1: number, a4: [number, number]): Record<string, Corners> => ({ A1: [x0, 700, x1, 1135], A2: [x0, 265, x1, 700], A3: [x0, 65, x1, 265], A4: [a4[0], 65, a4[1], 265] });
const PLAN: Record<string, Record<string, Corners>> = {
  // A4 is one area on the plan, between the two A3 areas. Each furnace building keeps its own records, so each gets the half on its side.
  F20: hall(154, 478, [478, 594]), F10: hall(710, 1034, [594, 710]),
  UTB: { Y1: [530, 897, 657, 1135], Y2: [530, 727, 657, 897], Y3: [530, 587, 657, 727], Y4: [530, 340, 657, 587] },
  BAH: { none: [550, 1475, 627, 1740] }, DSB: { none: [1175, 1400, 1335, 1505] }, GUH: { none: [940, -70, 1034, -10] },
};
/** On the plan, but without equipment in the documents. */
const LANDMARKS: [string, string, Corners][] = [["FS2", "Filtration systems 2", [180, 1135, 340, 1395]], ["FS1", "Filtration systems 1", [852, 1135, 1040, 1390]], ["CT2", "Cullet tower 2", [410, 1135, 460, 1315]], ["CT1", "Cullet tower 1", [730, 1135, 778, 1310]], ["CS2", "Cullet storage area 2", [154, 1500, 305, 1755]], ["CS1", "Cullet storage area 1", [875, 1485, 1030, 1795]], ["UG", "Underground gallery", [460, 1325, 527, 1505]], ["UG", "Underground gallery", [660, 1320, 724, 1500]]];
/** The passages between the halls, the one to the Batch house and the wide end of the Batch house. */
const LINKS: Corners[] = [[478, 435, 530, 465], [657, 435, 710, 465], [478, 683, 530, 718], [657, 683, 710, 718], [478, 880, 530, 910], [657, 880, 710, 910], [578, 1135, 607, 1475], [457, 1740, 720, 1795]];
/** The road along F10, the way in from the round-about, the paved field beside the gate, and the truck parking. */
const PAVED: Corners[] = [[1042, -210, 1088, 1800], [1088, 125, 1330, 185], [1095, 262, 1330, 570], [940, -210, 1034, -90]];
const ROUNDABOUT = [1365, 155] as const;
const px = (x: number) => (x - ORIGIN[0]) * METRE, pz = (y: number) => (y - ORIGIN[1]) * METRE;
const rect = ([x0, y0, x1, y1]: Corners): Rect => ({ x: px((x0 + x1) / 2), z: pz((y0 + y1) / 2), w: (x1 - x0) * METRE, d: (y1 - y0) * METRE });
/** The size of a square that has no place on the plan. */
export const ZONE = { width: 14, depth: 13 };
const GAP = 4;
export function siteLayout(map: SiteMap): Site {
  const cells: Cell[] = [], blocks: Block[] = [], unplaced: string[] = [], drawn = map.buildings.filter((b) => b.levels.length), onPlan = drawn.some((b) => PLAN[b.code ?? ""]);
  for (const b of drawn) {
    const own = map.items.filter((i) => i.building === b.code), code = key(b.code), plan = PLAN[code], aside: Rect[] = [];
    const zones: (string | null)[] = [...b.zones, ...(!b.zones.length || own.some((i) => i.zone === null && i.levelM !== null) ? [null] : [])];
    // Buildings that are not on the plan wait beyond the street. What has no known zone stands apart behind the A3/A4 end, because it is not a place in the building.
    const base = plan ? rect(Object.values(plan)[0]!) : { x: px(1480) + ZONE.width / 2, z: -unplaced.length * 40, w: ZONE.width, d: ZONE.depth }, end = plan ? pz(65) - GAP : base.z + ZONE.depth / 2;
    if (!plan) unplaced.push(b.name);
    const places = zones.map((zone) => { const at = plan?.[key(zone)]; if (at) return { zone, r: rect(at), known: true }; const r = { x: base.x, z: end - (aside.length + 0.5) * ZONE.depth, w: ZONE.width, d: ZONE.depth }; aside.push(r); return { zone, r, known: false }; });
    for (const { zone, r } of places) for (const level of b.levels) cells.push({ id: `${code}|${key(zone)}|${level}`, building: code, name: b.name, zone, level, ...r, items: own.filter((e) => e.zone === zone && e.levelM === level), rooms: map.rooms.filter((m) => m.building === b.code && m.zone === zone && m.levelM === level) });
    const known = places.filter((p) => p.known), main = (known.length ? known : places).filter((p, _, all) => p.r.x === all[0]!.r.x);
    blocks.push({ code, name: b.name, min: [main[0]!.r.x - main[0]!.r.w / 2, Math.min(...b.levels), Math.min(...main.map((p) => p.r.z - p.r.d / 2))], max: [main[0]!.r.x + main[0]!.r.w / 2, Math.max(...b.levels) + 2.5, Math.max(...main.map((p) => p.r.z + p.r.d / 2))], levels: b.levels,
      zones: b.zones.length ? places.map(({ zone, r, known }) => ({ name: zone ?? "Zone ?", z: r.z, label: !known || main.some((p) => p.r === r) ? [r.x + r.w / 2 + 2.5, r.z] : [r.x, r.z - r.d / 2 - 2.5] })) : [] });
  }
  const bah = blocks.find((b) => b.code === "BAH"), utb = blocks.find((b) => b.code === "UTB");
  return {
    cells, blocks, unplaced, undrawn: map.items.filter((i) => i.levelM === null).length,
    landmarks: onPlan ? LANDMARKS.map(([short, name, c]) => ({ short, name, ...rect(c) })) : [], links: onPlan ? LINKS.map(rect) : [], paved: onPlan ? PAVED.map(rect) : [], roundabout: onPlan ? { x: px(ROUNDABOUT[0]), z: pz(ROUNDABOUT[1]) } : null,
    conveyor: bah && utb ? { from: [(bah.min[0] + bah.max[0]) / 2, 1, bah.min[2]], to: [(utb.min[0] + utb.max[0]) / 2, utb.max[1] - 2.5, utb.max[2]] } : null,
  };
}
/** The floors that get a button, lowest first: those of the chosen buildings, or those the zoned buildings share. */
export const floorsOf = (blocks: Block[], chosen: Block[] = []) => [...new Set((chosen.length ? chosen : blocks.filter((b) => b.zones.length)).flatMap((b) => b.levels))].sort((a, b) => a - b);
/** The short names, for phones. F10, BH and CT are the site owner's (29/12/2026); UT is how the panels of Utility start; DSB and GUH are the codes in the documents. */
const SHORT: Record<string, string> = { UTB: "UT", BAH: "BH", DSB: "DSB", GUH: "GUH" };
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
export const OUTWARD: Record<Placement, [number, number]> = { front: [1, 0], back: [-1, 0], left: [0, 1], right: [0, -1], corridor_left: [0, 1], corridor_right: [0, -1], corridor_front: [0, 0], corridor_center: [0, 0], corridor_back: [0, 0] };
/** The way from left to right along a wall, for someone inside who faces it. In the corridor: along a side for someone facing that side, elsewhere for someone who comes from the entrance. */
export const RIGHTWARD: Record<Placement, [number, number]> = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0], corridor_left: [-1, 0], corridor_right: [1, 0], corridor_front: [0, -1], corridor_center: [0, -1], corridor_back: [0, -1] };
/** By wall or part of the corridor, then from left to right, then by name. */
export const byPlace = (a: Pick<MapItem, "wall" | "position" | "equipmentId">, b: typeof a) => (a.wall ? PLACEMENTS.indexOf(a.wall) : 9) - (b.wall ? PLACEMENTS.indexOf(b.wall) : 9) || (a.position ?? 99) - (b.position ?? 99) || a.equipmentId.localeCompare(b.equipmentId, undefined, { numeric: true });

type Standing = Pick<MapItem, "wall" | "position">;
/** Leaves a gap around, less in a very small space. */
const shrink = (r: Rect, gap: number): Rect => { const by = Math.min(gap, Math.min(r.w, r.d) * 0.2); return { ...r, w: r.w - by, d: r.d - by }; };
/** A strip cut into n equal pieces from left to right. */
const split = (r: Rect, [rx, rz]: [number, number], n: number): Rect[] => Array.from({ length: n }, (_, i) => { const t = (i - (n - 1) / 2) * (rx ? r.w : r.d) / n; return { x: r.x + rx * t, z: r.z + rz * t, w: rx ? r.w / n : r.w, d: rx ? r.d : r.d / n }; });
interface Floor { at: Record<Placement, Rect>; corridor: Rect | null; rest: Rect[] }
/**
 * Divides a space. need: how deep the strip for each place has to be, 0 when nothing stands there. The left and right walls end where the front and back ones begin, so nothing meets in a corner.
 * The corridor runs through the middle from the front to the back. Its real place and width are not recorded.
 */
function divide(r: Rect, need: Record<Placement, number>, loose: boolean): Floor {
  const { front, back, left, right } = need, m: Rect = { x: r.x + (back - front) / 2, z: r.z + (right - left) / 2, w: r.w - front - back, d: r.d - left - right };
  const wall = (w: Wall): Rect => { const [ox, oz] = OUTWARD[w]; return { x: ox ? r.x + ox * (r.w - need[w]) / 2 : m.x, z: r.z + oz * (r.d - need[w]) / 2, w: ox ? need[w] : m.w, d: ox ? r.d : need[w] }; };
  const used = CORRIDOR.some((c) => need[c]), wide = Math.max(2.4, need.corridor_front, need.corridor_center, need.corridor_back), total = need.corridor_left + wide + need.corridor_right, scale = used ? Math.min(1, m.d * (loose ? 0.6 : 0.95) / total) : 0;
  const d = total * scale, l = need.corridor_left * scale, rr = need.corridor_right * scale, middle: Rect = { x: m.x, z: m.z + (rr - l) / 2, w: m.w, d: d - l - rr }, third = (n: number): Rect => ({ ...middle, x: middle.x + n * m.w / 3, w: m.w / 3 }), beside = (m.d - d) / 2;
  return {
    at: { front: wall("front"), back: wall("back"), left: wall("left"), right: wall("right"), corridor_front: third(1), corridor_center: third(0), corridor_back: third(-1), corridor_left: { ...m, z: m.z + (d - l) / 2, d: l }, corridor_right: { ...m, z: m.z - (d - rr) / 2, d: rr } },
    corridor: used ? { ...m, d } : null, rest: used ? [1, -1].map((s) => ({ ...m, z: m.z + s * (m.d - beside) / 2, d: beside })) : [m],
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
/** One zone on one level: its rooms along their walls or in the corridor, and a box for every item, in list order. Places are measured from the middle of the zone. */
export function furnish({ items, rooms, w = ZONE.width, d = ZONE.depth }: { items: (Standing & { roomId: string | null })[]; rooms: MapRoom[]; w?: number; d?: number }): { boxes: Box[]; rooms: (Rect & { room: MapRoom })[]; corridor: Rect | null } {
  const area: Rect = { x: 0, z: 0, w: w - 0.6, d: d - 0.6 }, out: Box[] = [], drawn: (Rect & { room: MapRoom })[] = [], of = (p: Placement) => rooms.filter((r) => r.wall === p).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const outside = items.flatMap((i, n) => rooms.some((r) => r._id === i.roomId) ? [] : [n]), here = (p: Placement | null) => outside.filter((n) => items[n]!.wall === p);
  const floor = divide(area, needs((p) => Math.max(of(p).length ? p.startsWith("corridor_") ? CORRIDOR_ROOM : ROOM_DEPTH : 0, depthOf(p, items, here(p), 1.1))), here(null).length > 0);
  for (const p of PLACEMENTS) {
    // Panels on the same wall outside the rooms get a piece of their own, after the rooms.
    const own = of(p), panels = here(p), parts = split(floor.at[p], RIGHTWARD[p], own.length + (panels.length ? 1 : 0)).map((r) => own.length ? shrink(r, 0.25) : r);
    own.forEach((room, i) => { const r = parts[i]!, inside = items.flatMap((e, n) => e.roomId === room._id ? [n] : []); drawn.push({ ...r, room }); stand(shrink(r, 0.2), inside.map((n) => items[n]!)).forEach((b, k) => { out[inside[k]!] = b; }); });
    if (panels.length) line(parts[own.length]!, p, items, panels, out);
  }
  scatter(floor.rest, here(null), out);
  return { boxes: out, rooms: drawn, corridor: floor.corridor };
}
