import { CORRIDOR, PLACEMENTS, WALLS, type Placement, type Wall } from "@utilitytech/shared/types";

export interface MapItem { _id: string; equipmentId: string; description: string | null; category: string; verified: boolean; building: string | null; zone: string | null; levelM: number | null; room: string | null; place: string | null; wall: Placement | null; position: number | null; roomId: string | null; revision: number }
export interface MapRoom { _id: string; name: string; building: string; buildingName: string; zone: string | null; levelM: number; wall: Placement; revision: number }
export interface SiteMap { rooms: MapRoom[]; buildings: { code: string | null; name: string; zones: string[]; levels: number[] }[]; items: MapItem[]; missing: number }
export interface Spot { building: string; zone?: string; level?: string }

/** "none" in the address stands for a zone or level the documents do not state. */
export const key = (v: string | number | null) => v === null ? "none" : String(v);

export interface Cell { id: string; building: string; name: string; zone: string | null; level: number; x: number; z: number; items: MapItem[]; rooms: MapRoom[] }
export interface Block { code: string; name: string; min: [number, number, number]; max: [number, number, number]; zones: { name: string; z: number }[]; levels: number[] }
export interface Site { cells: Cell[]; blocks: Block[]; undrawn: number; unplaced: string[]; conveyor: { from: [number, number, number]; to: [number, number, number] } | null; road: { x: number; from: number; to: number; entrance: number } | null; warehouse: { min: [number, number, number]; max: [number, number, number] } | null; parking: { x: number; z: number; width: number; depth: number } | null }

/**
 * Metres. x runs from F20 to the road, z from the warehouse end to the Batch house end.
 * Level heights come from the documents. The site owner gave the places of the buildings, the conveyor, A1 and Y1 at the Batch house end and the
 * warehouse at the back (28/12/2026), with a picture of the site. The register agrees: A1 is the hot end, A3/A4 the warehouse side. Sizes and distances are estimates, and every zone gets the same size.
 */
export const ZONE = { width: 14, depth: 13 };
const GAP = 3, BETWEEN = 2, YARD = 16, ROAD = 16, WAREHOUSE = { depth: 34, height: 10 };
/** From the far side to the road. A building without zones that is not named here has no known place. */
const ROW = ["F20", "UTB", "F10"];
export function siteLayout(map: SiteMap): Site {
  const cells: Cell[] = [], blocks: Block[] = [], unplaced: string[] = [], drawn = map.buildings.filter((b) => b.levels.length), zoned = drawn.filter((b) => b.zones.length);
  const place = (c: string | null) => { const i = ROW.indexOf(c ?? ""); return i < 0 ? ROW.length : i; }, row = [...zoned].sort((a, b) => place(a.code) - place(b.code)), east = row.length * (ZONE.width + BETWEEN) - BETWEEN;
  // The far end of the halls, and behind that the far end of the warehouse.
  const back = -Math.max(0, ...zoned.map((b) => b.zones.length * ZONE.depth + (map.items.some((i) => i.building === b.code && i.zone === null && i.levelM !== null) ? GAP + ZONE.depth : 0))), beyond = back - 4 - WAREHOUSE.depth, nearRoad = east + ROAD - 9;
  for (const b of drawn) {
    const own = map.items.filter((i) => i.building === b.code), code = key(b.code), at = row.indexOf(b), wide = at >= 0;
    const zones: (string | null)[] = [...b.zones, ...(!b.zones.length || own.some((i) => i.zone === null && i.levelM !== null) ? [null] : [])];
    let x = at * (ZONE.width + BETWEEN) + ZONE.width / 2, front = 0;
    // In front: the Batch house, between F20 and Utility, and the Distribution building in the corner by the street. The Guard house is past the warehouse. Others wait beyond the road.
    if (!wide) { if (b.code === "DSB") { x = nearRoad; front = YARD + ZONE.depth + 6; } else if (b.code === "GUH") { x = nearRoad; front = beyond - 4; } else if (b.code === "BAH") { x = Math.max(0, row.findIndex((r) => r.code === "UTB")) * (ZONE.width + BETWEEN) - 1; front = YARD + ZONE.depth; } else { x = east + ROAD + 8 + ZONE.width / 2; front = -unplaced.length * (ZONE.depth + 10); unplaced.push(b.name); } }
    // A square for "no zone given" stands apart, because it is not a place in the building.
    const z = (i: number) => front - (i + 0.5) * ZONE.depth - (wide && zones[i] === null ? GAP : 0);
    zones.forEach((zone, i) => { for (const level of b.levels) cells.push({ id: `${code}|${key(zone)}|${level}`, building: code, name: b.name, zone, level, x, z: z(i), items: own.filter((e) => e.zone === zone && e.levelM === level), rooms: map.rooms.filter((r) => r.building === b.code && r.zone === zone && r.levelM === level) }); });
    blocks.push({ code, name: b.name, min: [x - ZONE.width / 2, Math.min(...b.levels), z(zones.length - 1) - ZONE.depth / 2], max: [x + ZONE.width / 2, Math.max(...b.levels) + 2.5, front], zones: wide ? zones.map((n, i) => ({ name: n ?? "Zone ?", z: z(i) })) : [], levels: b.levels });
  }
  const bah = blocks.find((b) => b.code === "BAH"), utb = blocks.find((b) => b.code === "UTB"), guh = blocks.find((b) => b.code === "GUH");
  return {
    cells, blocks, unplaced, undrawn: map.items.filter((i) => i.levelM === null).length,
    conveyor: bah && utb ? { from: [bah.max[0] - 2, 1, bah.min[2]], to: [(utb.min[0] + utb.max[0]) / 2, utb.max[1] - 2.5, utb.max[2]] } : null,
    road: row.some((b) => b.code === "F10") ? { x: east + ROAD, from: YARD + ZONE.depth + 10, to: beyond - (guh ? ZONE.depth + 22 : 4), entrance: back } : null,
    // A landmark only: the documents give no level for what stands there.
    warehouse: row.length ? { min: [0, 0, beyond], max: [east, WAREHOUSE.height, back - 4] } : null,
    parking: guh ? { x: nearRoad, z: guh.min[2] - 8, width: 13, depth: 12 } : null,
  };
}
/** The floors that get a button, lowest first: those of the chosen buildings, or those the zoned buildings share. */
export const floorsOf = (blocks: Block[], chosen: Block[] = []) => [...new Set((chosen.length ? chosen : blocks.filter((b) => b.zones.length)).flatMap((b) => b.levels))].sort((a, b) => a - b);
/** The name people on site use: Utility, F10, Batch house. */
export const shortName = (b: Block) => /^F\d+$/.test(b.code) ? b.code : b.name.replace(/\s*\(.*\)$/, "").replace(/ building$/, "");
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
export function furnish({ items, rooms }: { items: (Standing & { roomId: string | null })[]; rooms: MapRoom[] }): { boxes: Box[]; rooms: (Rect & { room: MapRoom })[]; corridor: Rect | null } {
  const area: Rect = { x: 0, z: 0, w: ZONE.width - 0.6, d: ZONE.depth - 0.6 }, out: Box[] = [], drawn: (Rect & { room: MapRoom })[] = [], of = (p: Placement) => rooms.filter((r) => r.wall === p).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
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
