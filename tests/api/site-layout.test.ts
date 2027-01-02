import { describe, expect, it } from "vitest";
import { CORRIDOR, PLACEMENTS } from "@utilitytech/shared/types";
import { boxes, floorsOf, furnish, key, levelFrom, OUTWARD, places, REAL, RIGHTWARD, ROOF, stand, shortName, siteLayout, zoneTitle, ZONE, type Box, type MapItem, type MapRoom, type SiteMap } from "../../apps/web/src/features/site-layout.ts";

const item = (id: string, building: string | null, zone: string | null, levelM: number | null): MapItem => ({ _id: id, equipmentId: id, description: null, category: "DP", verified: false, building, zone, levelM, room: null, place: null, wall: null, position: null, roomId: null, revision: 0 });
const map: SiteMap = { missing: 0, rooms: [], buildings: [
  { code: "UTB", name: "Utility building", zones: ["Y1", "Y2"], levels: [9, 0, -3.7] }, { code: "F20", name: "Furnace building 20", zones: ["A1", "A2"], levels: [9, 0] },
  { code: "BAH", name: "Batch house", zones: [], levels: [32.5, 0] }, { code: "DSB", name: "Distribution building", zones: [], levels: [0] }, { code: null, name: "Other places", zones: [], levels: [] },
], items: [item("a", "UTB", "Y1", 9), item("b", "UTB", "Y1", 9), item("c", "UTB", null, 9), item("d", "UTB", null, null), item("e", "BAH", null, 32.5), item("f", null, null, null)] };

const apart = (a: Pick<Box, "x" | "z" | "w" | "d">, b: typeof a) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-6 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2 - 1e-6;
const clear = (all: Box[]) => all.forEach((a, i) => { for (const b of all.slice(i + 1)) expect(apart(a, b), JSON.stringify([a, b])).toBe(true); });
const inside = (all: Box[], r: Pick<Box, "x" | "z" | "w" | "d">) => { for (const b of all) { expect(Math.abs(b.x - r.x) + b.w / 2).toBeLessThanOrEqual(r.w / 2 + 1e-6); expect(Math.abs(b.z - r.z) + b.d / 2).toBeLessThanOrEqual(r.d / 2 + 1e-6); } };

describe("3D model layout", () => {
  const { cells, blocks, undrawn } = siteLayout(map), at = (id: string) => cells.find((c) => c.id === id);
  it("puts every item with a level on its own floor and counts the others", () => {
    expect(at("UTB|Y1|9")!.items.map((i) => i.equipmentId)).toEqual(["a", "b"]); expect(at("UTB|none|9")!.items).toHaveLength(1); expect(at("BAH|none|32.5")!.items).toHaveLength(1);
    expect(undrawn).toBe(2); expect(cells.reduce((n, c) => n + c.items.length, 0) + undrawn).toBe(map.items.length);
  });
  it("draws the roof above the highest floor, without giving it a height", () => {
    const up = { ...item("roof", "UTB", "Y2", null), roof: true }, s = siteLayout({ ...map, items: [...map.items, up] }), c = s.cells.find((x) => x.id === `UTB|Y2|${ROOF}`)!;
    expect(c.items.map((i) => i.equipmentId)).toEqual(["roof"]); expect(c.y).toBeGreaterThan(9); expect(Number.isFinite(c.y)).toBe(true); expect(s.undrawn).toBe(undrawn);
    expect(floorsOf(s.blocks)).toEqual([-3.7, 0, 9, ROOF]); expect(key(ROOF)).toBe("roof"); expect(levelFrom("roof")).toBe(ROOF); expect(levelFrom("-3.7")).toBe(-3.7);
    expect(floorsOf(blocks)).not.toContain(ROOF);
  });
  it("uses the documented level as height, and shows empty buildings", () => {
    expect(at("UTB|Y2|-3.7")!.level).toBe(-3.7); expect(cells.filter((c) => c.building === "F20")).toHaveLength(4); expect(blocks.map((b) => b.code)).toEqual(["UTB", "F20", "BAH", "DSB"]);
  });
  it("follows the site plan: F10 at the road, Utility in the middle, F20 beyond, Batch house in front, A4 between the A3 areas", () => {
    const four = { zones: ["A1", "A2", "A3", "A4"], levels: [0] }, s = siteLayout({ ...map, buildings: [{ code: "UTB", name: "Utility building", zones: ["Y1", "Y2", "Y3", "Y4"], levels: [0] }, { code: "F10", name: "Furnace building 10", ...four }, { code: "F20", name: "Furnace building 20", ...four }, ...map.buildings.slice(2), { code: "GUH", name: "Guard house", zones: [], levels: [3.7] }, { code: "LPG", name: "LPG building", zones: [], levels: [0] }] });
    const b = (c: string) => s.blocks.find((x) => x.code === c)!, cell = (id: string) => s.cells.find((c) => c.id === id)!, road = s.paved[0]!;
    expect(road.x).toBeGreaterThan(b("F10").max[0]); const wh = s.landmarks.find((l) => l.short === "WH")!, a3 = cell("F10|A3|0"), real = REAL / (14 / 56.6);
    // Real sizes, from the areas printed on the plan: the 800 m2 storage is 88.3 x 44.3 units.
    expect(88.3 * 44.3 * REAL ** 2).toBeGreaterThan(792); expect(88.3 * 44.3 * REAL ** 2).toBeLessThan(808); expect(cell("UTB|Y1|0").w * real).toBeCloseTo(25.6, 1); expect(cell("F10|A1|0").w * real).toBeCloseTo(64.6, 1);
    expect(wh.z + wh.d / 2).toBeLessThan(a3.z - a3.d / 2 + 0.01); expect(b("GUH").max[2]).toBeLessThan(wh.z - wh.d / 2); expect(s.parking!.z).toBeLessThan(b("GUH").min[2]); expect(b("F10").min[0]).toBeGreaterThan(b("UTB").max[0]); expect(b("UTB").min[0]).toBeGreaterThan(b("F20").max[0]); expect(b("BAH").min[2]).toBeGreaterThan(b("UTB").max[2]); expect(s.roundabout!.x).toBeGreaterThan(b("GUH").max[0]);
    for (const [c, z] of [["UTB", "Y"], ["F10", "A"], ["F20", "A"]]) for (const n of [1, 2]) expect(cell(`${c}|${z}${n}|0`).z).toBeGreaterThan(cell(`${c}|${z}${n + 1}|0`).z);
    // A4 lies behind Utility and touches both furnace buildings.
    for (const c of ["F10", "F20"]) { const a3 = cell(`${c}|A3|0`), a4 = cell(`${c}|A4|0`); expect(a4.z).toBeCloseTo(a3.z); expect(Math.abs(a4.x - a3.x)).toBeCloseTo((a4.w + a3.w) / 2); expect(a4.z + a4.d / 2).toBeLessThan(b("UTB").min[2]); }
    expect(cell("F10|A4|0").x - cell("F20|A4|0").x).toBeCloseTo(cell("F10|A4|0").w); const ground = s.cells.filter((c) => c.building !== "BAH" || c.level === 0); clear(ground.map((c) => ({ ...c, h: 1 })));
    expect(b("DSB").min[0]).toBeGreaterThan(road.x); expect(b("DSB").min[2]).toBeGreaterThan(b("F10").max[2]); expect(s.unplaced).toEqual(["LPG building"]); expect(b("LPG").min[0]).toBeGreaterThan(s.roundabout!.x); expect(s.conveyor!.from[2]).toBe(b("BAH").min[2]); expect(s.conveyor!.to[2]).toBe(b("UTB").max[2]);
    expect(s.landmarks).toHaveLength(9); clear([...s.landmarks, ...ground].map((r) => ({ ...r, h: 1 })));
  });
  it("keeps items without a known zone off the buildings, and draws no plan for other sites", () => {
    const s = siteLayout({ ...map, items: [...map.items, item("g", "UTB", "Y(1-4)", 9)], buildings: map.buildings.map((b) => b.code === "UTB" ? { ...b, zones: ["Y(1-4)", "Y1", "Y2"] } : b) }), of = (z: string) => s.cells.find((c) => c.id === `UTB|${z}|9`)!;
    expect(of("Y(1-4)").items).toHaveLength(1); expect(of("none").items).toHaveLength(1); clear(["Y(1-4)", "none", "Y1", "Y2"].map((z) => ({ ...of(z), h: 1 }))); expect(of("none").z).toBeLessThan(s.landmarks[0]!.z - s.landmarks[0]!.d / 2); const near = siteLayout({ ...map, items: map.items }, "UTB").cells.find((c) => c.zone === null)!; expect(near.z).toBeGreaterThan(of("none").z);
    const other = siteLayout({ ...map, buildings: [{ code: "X", name: "X", zones: ["Z1", "Z2"], levels: [0] }] }); expect(other.landmarks).toEqual([]); expect(other.roundabout).toBeNull(); expect(other.unplaced).toEqual(["X"]); clear(other.cells.map((c) => ({ ...c, h: 1 })));
  });
  it("puts the numbered places of the ground floor plan in their building", () => {
    const four = { zones: ["A1", "A2", "A3", "A4"], levels: [0] }, s = siteLayout({ ...map, buildings: [{ code: "F10", name: "F10", ...four }, { code: "UTB", name: "U", zones: ["Y1", "Y2", "Y3", "Y4"], levels: [0] }] }), cell = (id: string) => s.cells.find((c) => c.id === `${id}|0`)!, at = (n: number) => places.find((p) => p.n === n)!;
    expect(places.map((p) => p.n)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    // The smoking area is outside, between F10 and Utility. The entrances 1, 6, 10 and 16 are on the road side.
    for (const p of places) { const b = s.blocks.find((x) => x.code === p.building)!; if (p.n !== 13) { expect(p.x).toBeGreaterThan(b.min[0] - 0.5); expect(p.x).toBeLessThan(b.max[0] + 0.5); } expect(p.z).toBeGreaterThan(b.min[2]); expect(p.z).toBeLessThan(b.max[2]); }
    expect(at(13).x).toBeLessThan(cell("F10|A2").x - cell("F10|A2").w / 2); expect(at(13).x).toBeGreaterThan(cell("UTB|Y1").x + cell("UTB|Y1").w / 2); for (const n of [1, 6, 10, 16]) expect(at(n).x).toBeGreaterThan(cell("F10|A2").x + cell("F10|A2").w * 0.4);
    const inside = (n: number, c: string) => Math.abs(at(n).z - cell(c).z) < cell(c).d / 2; expect(inside(10, "F10|A1")).toBe(true); expect(inside(15, "F10|A2")).toBe(true);
  });
  it("draws the warehouse once: as a building when it is in the list, otherwise as scenery", () => {
    const wh = (m: SiteMap) => { const s = siteLayout(m); return { s, scenery: s.landmarks.find((l) => l.short === "WH"), cell: s.cells.find((c) => c.id === "AWH|none|0") }; };
    const without = wh(map), withIt = wh({ ...map, buildings: [...map.buildings, { code: "AWH", name: "Automated warehouse", zones: [], levels: [0] }] });
    expect(without.scenery).toBeDefined(); expect(without.cell).toBeUndefined(); expect(withIt.scenery).toBeUndefined(); expect(withIt.s.unplaced).toEqual([]);
    expect(withIt.cell).toMatchObject({ x: without.scenery!.x, z: without.scenery!.z, w: without.scenery!.w, d: without.scenery!.d });
  });
  it("puts the four bridges between F10 and Utility, counted from the Batch house, the first at the start of Y1 and A1", () => {
    const s = siteLayout({ ...map, items: [{ ...item("tp", "BRG", "B1", 9), wall: "right" }], buildings: [{ code: "UTB", name: "U", zones: ["Y1", "Y2", "Y3", "Y4"], levels: [9] }, { code: "F10", name: "F10", zones: ["A1", "A2-1", "A2-2", "A3", "A4"], levels: [9] }, { code: "BRG", name: "Bridges", zones: ["B1", "B2", "B3", "B4"], levels: [9] }] });
    const c = (id: string) => s.cells.find((x) => x.id === `${id}|9`)!, a1 = c("F10|A1"), y1 = c("UTB|Y1"), all = ["B1", "B2", "B3", "B4"].map((z) => c(`BRG|${z}`)), one = all[0]!; clear(s.cells.map((r) => ({ ...r, h: 1 })));
    for (const b of all) expect(b.x + b.w / 2).toBeCloseTo(a1.x - a1.w / 2); for (const b of all) expect(b.x - b.w / 2).toBeCloseTo(y1.x + y1.w / 2);
    expect(all.map((b) => b.z)).toEqual(all.map((b) => b.z).sort((p, q) => q - p));
    // Utility and F10 start on the same line, and the first bridge right behind it.
    expect(y1.z + y1.d / 2).toBeCloseTo(a1.z + a1.d / 2); expect(Math.abs(one.z + one.d / 2 - a1.z - a1.d / 2)).toBeLessThan(0.2); clear([...s.links, ...s.cells.filter((x) => x.building !== "BRG")].map((r) => ({ ...r, h: 1 })));
    expect(one.items.map((i) => i.equipmentId)).toEqual(["tp"]); const [box] = furnish(one).boxes; expect(box!.z).toBeLessThan(0); expect(box!.w).toBeGreaterThan(box!.d); expect(zoneTitle("BRG", "B1")).toBe("B1, First bridge");
  });
  it("leads the second bridge into the corridor of Y2, between the mould workshop and the other panels", () => {
    const room: MapRoom = { _id: "mw", name: "Mould workshop", building: "UTB", buildingName: "U", zone: "Y2", levelM: 9, wall: "left", revision: 0 }, on = (id: string, wall: MapItem["wall"], position: number, roomId: string | null = null): MapItem => ({ ...item(id, "UTB", "Y2", 9), wall, position, roomId });
    const s = siteLayout({ ...map, rooms: [room], items: [on("MOW-UP1", "right", 1, "mw"), on("MOW-DP1", "right", 2, "mw"), on("UT-MCC.4", "corridor_right", 2), on("UT-DP2.1", "corridor_right", 3), on("JP-UP1", "right", 1)], buildings: [{ code: "UTB", name: "U", zones: ["Y1", "Y2", "Y3", "Y4"], levels: [9, 5.5] }, { code: "BRG", name: "Bridges", zones: ["B1", "B2"], levels: [9] }] });
    const c = (id: string) => s.cells.find((x) => x.id === id)!, y2 = c("UTB|Y2|9"), bridge = c("BRG|B2|9"), f = furnish(y2), k = f.corridor!, r = f.rooms[0]!, [up, dp, mcc, dp21, jp] = f.boxes as [Box, Box, Box, Box, Box];
    // The way through the corridor is in line with the bridge, and the workshop reaches up to it.
    expect(Math.abs(y2.z + k.z - bridge.z)).toBeLessThan(1); expect(r.z - r.d / 2 - k.z - k.d / 2).toBeGreaterThanOrEqual(0); expect(r.z - r.d / 2 - k.z - k.d / 2).toBeLessThan(0.3); expect(r.d).toBeGreaterThan(5);
    clear(f.boxes); inside([up, dp], r); inside([mcc, dp21], k); inside(f.boxes, { x: 0, z: 0, w: y2.w, d: y2.d }); for (const b of [up, dp]) expect(b.z - b.d / 2).toBeLessThan(r.z - r.d / 2 + 0.5); expect(up.x).toBeLessThan(dp.x); for (const b of [mcc, dp21]) expect(b.z).toBeLessThan(k.z); expect(jp.z).toBeLessThan(k.z - k.d);
    // Only on this level: below it Y2 starts at the bridge. The zones of a level still meet.
    expect(y2.d).toBeGreaterThan(c("UTB|Y2|5.5").d); for (const l of [9, 5.5]) expect(c(`UTB|Y1|${l}`).z - c(`UTB|Y1|${l}`).d / 2).toBeCloseTo(c(`UTB|Y2|${l}`).z + c(`UTB|Y2|${l}`).d / 2);
  });
  it("puts the IS machines between the second and the third bridge, and the Cold End after it", () => {
    const s = siteLayout({ ...map, rooms: [], items: [item("x", "F10", "A2", 5.5)], buildings: [{ code: "F10", name: "F10", zones: ["A1", "A2", "A2-1", "A2-2", "A3"], levels: [9, 5.5, 0] }, { code: "BRG", name: "Bridges", zones: ["B1", "B2", "B3", "B4"], levels: [9] }] }), c = (id: string) => s.cells.find((x) => x.id === id)!, top = (r: Box | { z: number; d: number }) => r.z + r.d / 2, end = (r: { z: number; d: number }) => r.z - r.d / 2;
    const second = c("BRG|B2|9"), third = c("BRG|B3|9"), ground = c("F10|A1|0"), furnace = furnish(ground).tower!;
    for (const l of [9, 5.5]) {
      const [a1, is, cold, a3] = ["A1", "A2-1", "A2-2", "A3"].map((z) => c(`F10|${z}|${l}`)) as [typeof ground, typeof ground, typeof ground, typeof ground];
      expect(top(is)).toBeLessThanOrEqual(end(second)); expect(end(is)).toBeGreaterThanOrEqual(top(third) - 1e-6); expect(top(cold)).toBeCloseTo(top(third)); expect(end(a1)).toBeCloseTo(top(is)); expect(end(is)).toBeCloseTo(top(cold)); expect(end(cold)).toBeCloseTo(top(a3)); expect(ground.z + end(furnace)).toBeGreaterThanOrEqual(top(is) - 1e-6);
    }
    const named = (items: MapItem[]) => siteLayout({ ...map, rooms: [], items, buildings: [{ code: "F10", name: "F10", zones: ["A1", "A2-1", "A2-2"], levels: [9, 0] }] }).blocks[0]!.zones.find((z) => z.name === "A2-1")!; expect(named([item("x", "F10", "A2-1", 9)]).label[1]).toBeCloseTo(c("F10|A2-1|9").z); expect(named([item("x", "F10", "A2-1", 0)]).label[1]).toBeCloseTo(c("F10|A2-1|0").z);
    const a2 = c("F10|A2|5.5"); expect(top(a2)).toBeCloseTo(top(c("F10|A2-1|5.5"))); expect(end(a2)).toBeCloseTo(end(c("F10|A2-2|5.5"))); expect(end(ground)).toBeLessThan(top(third));
  });
  it("leads the third bridge into the corridor of the Maintenance workshop in Y3", () => {
    const room: MapRoom = { _id: "me", name: "Maintenance workshop corridor", building: "UTB", buildingName: "U", zone: "Y3", levelM: 9, wall: "corridor_center", revision: 0 }, s = siteLayout({ ...map, rooms: [room, { ...room, _id: "ws", name: "Maintenance workshop", wall: "left" }], items: [1, 2].map((position) => ({ ...item(`ME${position}`, "UTB", "Y3", 9), wall: "right" as const, position, roomId: "me" })), buildings: [{ code: "UTB", name: "U", zones: ["Y1", "Y2", "Y3", "Y4"], levels: [9] }, { code: "BRG", name: "Bridges", zones: ["B1", "B2", "B3"], levels: [9] }] });
    const y3 = s.cells.find((c) => c.id === "UTB|Y3|9")!, bridge = s.cells.find((c) => c.id === "BRG|B3|9")!, f = furnish(y3), r = f.rooms.find((x) => x.room._id === "me")!, ws = f.rooms.find((x) => x.room._id === "ws")!; expect(ws.z - ws.d / 2 - f.corridor!.z - f.corridor!.d / 2).toBeGreaterThanOrEqual(-1e-6); expect(ws.z - ws.d / 2 - f.corridor!.z - f.corridor!.d / 2).toBeLessThan(0.3); expect(ws.d).toBeGreaterThan(5); expect(y3.z + y3.d / 2).toBeCloseTo(s.cells.find((c) => c.id === "UTB|Y2|9")!.z - s.cells.find((c) => c.id === "UTB|Y2|9")!.d / 2); expect(y3.z + r.z).toBeCloseTo(bridge.z); expect(y3.z + f.corridor!.z).toBeCloseTo(bridge.z);
    clear(f.boxes); inside(f.boxes, r); inside([{ ...r, h: 1 }], { x: 0, z: 0, w: y3.w, d: y3.d }); for (const b of f.boxes) expect(b.z).toBeLessThan(r.z); expect(f.boxes[0]!.x).toBeLessThan(f.boxes[1]!.x);
  });
  it("never lets two buildings overlap", () => {
    for (const a of blocks) for (const b of blocks) if (a !== b) expect(a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[2] <= b.min[2] || b.max[2] <= a.min[2]).toBe(true);
  });
  it("offers the floors of the zoned buildings, or those of the chosen building", () => {
    expect(floorsOf(blocks)).toEqual([-3.7, 0, 9]); expect(floorsOf(blocks, blocks.filter((b) => b.code === "BAH"))).toEqual([0, 32.5]);
    expect(blocks.map(shortName)).toEqual(["UT", "F20", "BH", "DSB"]);
  });
  it("puts panels against their own wall, clear of each other", () => {
    // Front is the road side, left the Batch house, right the warehouse.
    const s = siteLayout(map), utb = s.blocks.find((b) => b.code === "UTB")!, bah = s.blocks.find((b) => b.code === "BAH")!; expect(OUTWARD.front[0]).toBe(1); expect(Math.sign(bah.min[2] - utb.min[2])).toBe(OUTWARD.left[1]); expect(Math.sign(s.cells.find((c) => c.zone === "Y2")!.z - s.cells.find((c) => c.zone === "Y1")!.z)).toBe(OUTWARD.right[1]);
    const area = { x: 0, z: 0, w: ZONE.width - 0.6, d: ZONE.depth - 0.6 };
    for (const n of [1, 5, 20]) {
      const items = [null, "front", "back", "left", "right"].flatMap((wall) => Array.from({ length: n }, () => ({ wall: wall as any, position: null }))), all = stand(area, items); expect(all).toHaveLength(items.length); clear(all); inside(all, area);
      all.forEach((b, i) => { const w = items[i]!.wall; if (w) { const [x, z] = OUTWARD[w as "front"]; expect(x ? b.d > b.w : b.w > b.d, `${w}: long side on the wall`).toBe(true); expect(Math.abs(x ? area.w / 2 - b.x * x - b.w / 2 : area.d / 2 - b.z * z - b.d / 2)).toBeLessThan(0.3); } });
    }
  });
  it("orders panels by number from left to right, for someone inside who faces the wall", () => {
    // Facing the round-about side, the Batch house end is on the right hand.
    expect(RIGHTWARD.front).toEqual([0, 1]); expect(RIGHTWARD.left).toEqual([-1, 0]);
    for (const wall of ["front", "back", "left", "right"] as const) {
      const [ox, oz] = OUTWARD[wall], [rx, rz] = RIGHTWARD[wall]; expect([rx, rz].map((v) => v + 0)).toEqual([-oz + 0, ox + 0]);
      const at = stand({ x: 0, z: 0, w: 13, d: 12 }, [5, null, 1, 3, 20].map((position) => ({ wall, position }))).map((b) => b.x * rx + b.z * rz), [five, none, one, three, twenty] = at as [number, number, number, number, number];
      expect(one).toBeLessThan(three); expect(three).toBeLessThan(five); expect(five).toBeLessThan(twenty); expect(twenty).toBeLessThan(none); expect(three - one).toBeCloseTo(five - three);
    }
  });
  it("draws rooms along their wall, with their panels inside and the others outside", () => {
    const room = (id: string, wall: MapRoom["wall"]): MapRoom => ({ _id: id, name: id, building: "UTB", buildingName: "U", zone: "Y1", levelM: 0, wall, revision: 0 }), walls = ["front", "back", "left", "right"] as const;
    for (const rooms of [[room("r1", "back")], [room("r2", "front"), room("r10", "front"), room("r1", "front")], walls.flatMap((w) => [room(`${w}1`, w), room(`${w}2`, w)])]) {
      const items = [...rooms.map((r) => r._id), null, "gone"].flatMap((roomId) => [null, ...walls].flatMap((wall) => [1, 2, 3].map((position) => ({ roomId, wall, position: wall && position })))), f = furnish({ items, rooms }); expect(f.boxes).toHaveLength(items.length); expect(f.rooms).toHaveLength(rooms.length); for (const b of f.boxes) for (const v of Object.values(b)) expect(Number.isFinite(v)).toBe(true);
      clear(f.rooms.map((r) => ({ ...r, h: 1 }))); clear(f.boxes); inside(f.boxes, { x: 0, z: 0, w: ZONE.width, d: ZONE.depth });
      for (const r of f.rooms) { items.forEach((i, n) => { if (i.roomId === r.room._id) inside([f.boxes[n]!], r); else expect(apart(f.boxes[n]!, r)).toBe(true); }); const [x, z] = OUTWARD[r.room.wall]; expect(x ? r.x * x + r.w / 2 : r.z * z + r.d / 2).toBeGreaterThan((x ? ZONE.width : ZONE.depth) / 2 - 0.5); }
    }
    const row = furnish({ items: [], rooms: [room("r10", "front"), room("r2", "front")] }).rooms; expect(row.map((r) => r.room.name)).toEqual(["r2", "r10"]); expect(row[0]!.z).toBeLessThan(row[1]!.z);
    expect(siteLayout({ ...map, rooms: [room("r1", "back")] }).cells.find((c) => c.id === "UTB|Y1|0")!.rooms).toHaveLength(1);
  });
  it("splits A2 as on the site plan, and shows A2 itself only for what is recorded without its part", () => {
    const item = (zone: string, levelM: number): any => ({ _id: `${zone}${levelM}`, equipmentId: "X", building: "F10", zone, levelM, wall: null, position: null, roomId: null }), zones = ["A1", "A2", "A2-1", "A2-2", "A3", "A4"];
    const s = siteLayout({ ...map, rooms: [], buildings: [{ code: "F10", name: "F10", zones, levels: [9, 0] }], items: [item("A2", 0), item("A2-1", 9)] }), cell = (id: string) => s.cells.find((c) => c.id === `F10|${id}`);
    const a1 = cell("A1|0")!, one = cell("A2-1|0")!, two = cell("A2-2|0")!, a3 = cell("A3|0")!, all = cell("A2|0")!; expect(cell("A2|9")).toBeUndefined(); expect(all.whole).toBe(true); expect(one.whole).toBe(false); expect(cell("A2-1|9")!.items).toHaveLength(1);
    // From the Batch house to the warehouse, without gaps; both parts together are A2.
    for (const [a, b] of [[a1, one], [one, two], [two, a3]] as const) expect(a.z - a.d / 2).toBeCloseTo(b.z + b.d / 2); expect(one.d + two.d).toBeCloseTo(all.d); expect(one.d).toBeCloseTo(two.d, 0); expect(one.w).toBeCloseTo(all.w);
    // On the ground floor the plan's own halves stay: the last bridge is at the start of the second.
    const bridge = siteLayout({ ...map, buildings: [{ code: "F10", name: "F10", zones, levels: [0] }] }).links.filter((l) => l.x > two.x - two.w && l.x < two.x && l.z < one.z); expect(bridge).toHaveLength(1); expect(bridge[0]!.z).toBeLessThan(two.z + two.d / 2); expect(bridge[0]!.z).toBeGreaterThan(two.z);
    expect(zoneTitle("F10", "A2-2")).toBe("A2-2, Cold End"); expect(zoneTitle("F20", "A2-2")).toBe("A2-2");
  });
  it("stands the furnace in A1 of F10 as a rectangle that ends just past the second bridge, with the panels around it", () => {
    const b = (code: string) => ({ code, name: code, zones: ["A1", "A2-1"], levels: [9, 0] }), s = siteLayout({ ...map, rooms: [], items: [], buildings: [b("F10"), b("F20")] }), a1 = s.cells.find((c) => c.id === "F10|A1|0")!;
    expect(s.cells.filter((c) => c.tower).map((c) => [c.id, c.tower!.name, c.tower!.top])).toEqual([["F10|A1|0", "Furnace", 9]]);
    expect(["A1", "A2-1", "A2-2", "A3"].map((z) => zoneTitle("F10", z))).toEqual(["A1, Furnace", "A2-1, IS Machine", "A2-2, Cold End", "A3"]); expect(zoneTitle("F20", "A1")).toBe("A1");
    const items = [...Array.from({ length: 13 }, () => null), "back", "back"].map((wall, i) => ({ roomId: null, wall: wall as any, position: wall ? i - 12 : null })), f = furnish({ ...a1, items }), t = f.tower!;
    const [, second, third] = s.links.filter((l) => l.x < a1.x && Math.abs(l.x + l.w / 2 - a1.x + a1.w / 2) < 0.01).sort((p, q) => q.z - p.z).map((l) => ({ ...l, z: l.z - a1.z }));
    // Longer than wide. The second bridge is in the last third of it, and MCC6 and MCC7 on the back wall are between that bridge and the third.
    expect(t.d).toBeGreaterThan(t.w * 1.4); expect(second!.z - second!.d / 2).toBeGreaterThan(t.z - t.d / 2); expect(second!.z).toBeLessThan(t.z - t.d / 6); expect(third!.z).toBeLessThan(t.z - t.d / 2); for (const x of f.boxes.slice(-2)) { expect(x.z + x.d / 2).toBeLessThanOrEqual(second!.z - second!.d / 2 + 1e-6); expect(x.z - x.d / 2).toBeGreaterThanOrEqual(third!.z + third!.d / 2 - 1e-6); } expect(f.boxes[13]!.z).toBeGreaterThan(f.boxes[14]!.z);
    expect(Math.abs(t.x)).toBeLessThan(1); expect(f.boxes.filter(Boolean)).toHaveLength(15); clear(f.boxes); inside(f.boxes, { x: 0, z: 0, w: a1.w, d: a1.d }); for (const x of f.boxes) expect(apart(x, t)).toBe(true);
    const room: MapRoom = { _id: "m", name: "m", building: "F10", buildingName: "F", zone: "A1", levelM: 0, wall: "middle", revision: 0 }, both = furnish({ ...a1, items, rooms: [room] }); expect(apart(both.rooms[0]!, both.tower!)).toBe(true);
    expect(furnish({ items, rooms: [] }).tower).toBeNull();
    // Small rooms behind it: a quarter of its size, the first in line with its right side. The other panels keep clear of them.
    for (const walls of [["behind"], ["behind", "behind"], ["behind", "middle", "left", "right"]] as MapRoom["wall"][][]) {
      const rooms = walls.map((wall, i): MapRoom => ({ ...room, _id: `r${i}`, name: `r${i}`, wall })), all = [...items, { roomId: "r0", wall: null, position: null }, { roomId: "r0", wall: null, position: null }], g = furnish({ ...a1, items: all, rooms }), core = g.tower!, small = g.rooms.find((x) => x.room._id === "r0")!;
      expect(small.w * small.d).toBeCloseTo(core.w * core.d / 4); expect(small.x + small.w / 2).toBeLessThan(core.x - core.w / 2); expect(small.z - small.d / 2).toBeCloseTo(core.z - core.d / 2); expect(g.rooms).toHaveLength(walls.length);
      clear(g.boxes); inside(g.boxes, { x: 0, z: 0, w: a1.w, d: a1.d }); inside(g.boxes.slice(-2), small); clear([...g.rooms, core].map((x) => ({ ...x, h: 1 }))); for (const x of g.boxes.slice(0, -2)) for (const y of [core, ...g.rooms]) expect(apart(x, y)).toBe(true);
    }
    expect(furnish({ items: [], rooms: [{ ...room, wall: "behind" }], w: 35, d: 23 }).rooms[0]!.x).toBeCloseTo(0);
  });
  it("draws a room in the middle as a square, clear of everything else", () => {
    const room = (wall: MapRoom["wall"], k = 1): MapRoom => ({ _id: `${wall}${k}`, name: `${wall}${k}`, building: "F10", buildingName: "F", zone: "A2-2", levelM: 5.5, wall, revision: 0 }), one = furnish({ items: Array.from({ length: 9 }, () => ({ roomId: "middle1", wall: null, position: null })), rooms: [room("middle")], w: 35, d: 23 }), r = one.rooms[0]!;
    expect(r.w).toBeCloseTo(r.d); expect(r.w).toBeGreaterThan(10); expect(r.x).toBeCloseTo(0); expect(r.z).toBeCloseTo(0); expect(one.corridor).toBeNull(); clear(one.boxes); inside(one.boxes, r);
    for (const rooms of [[room("middle")], [room("middle"), room("middle", 2), room("back"), room("left")], [room("middle"), room("corridor_left")]]) {
      const items = [...rooms.map((x) => x._id), null].flatMap((roomId) => [null, null, null, ...PLACEMENTS].map((wall) => ({ roomId, wall, position: wall && 1 }))), f = furnish({ items, rooms, w: 35, d: 23 }); expect(f.boxes.filter(Boolean)).toHaveLength(items.length); expect(f.rooms).toHaveLength(rooms.length); clear(f.rooms.map((x) => ({ ...x, h: 1 }))); clear(f.boxes); inside(f.boxes, { x: 0, z: 0, w: 35, d: 23 });
      for (const x of f.rooms) items.forEach((i, n) => { if (i.roomId === x.room._id) inside([f.boxes[n]!], x); else expect(apart(f.boxes[n]!, x)).toBe(true); });
    }
  });
  it("makes a room deeper for many panels on its short wall, but not in a small zone", () => {
    // The right-back corner of the warehouse: six panels at the back end of a room along the right wall.
    const room: MapRoom = { _id: "r", name: "r", building: "AWH", buildingName: "W", zone: null, levelM: 0, wall: "right", revision: 0 }, six = Array.from({ length: 6 }, (_, i) => ({ roomId: "r", wall: "back" as const, position: i + 1 })), items = [...six, { roomId: "r", wall: "right" as const, position: null }];
    const big = furnish({ items, rooms: [room], w: 82, d: 60 }), small = furnish({ items, rooms: [room] });
    for (const b of big.boxes) expect(Math.max(b.w, b.d)).toBeGreaterThan(2); expect(big.rooms[0]!.d).toBeLessThan(60 * 0.3); expect(small.rooms[0]!.d).toBeLessThan(4.5);
    for (const f of [big, small]) { clear(f.boxes); inside(f.boxes, f.rooms[0]!); }
    for (const b of big.boxes.slice(0, 6)) { expect(b.x).toBeLessThan(-38); expect(b.z).toBeLessThan(-10); }
  });
  it("goes round the corner: numbered panels start at the left end of a long wall, one without a number stays in the middle", () => {
    const room: MapRoom = { _id: "r", name: "r", building: "AWH", buildingName: "W", zone: null, levelM: 0, wall: "right", revision: 0 }, on = (wall: "back" | "right", position: number | null) => ({ roomId: "r", wall, position });
    const f = furnish({ items: [on("back", 1), on("back", 2), on("back", 3), on("right", 1), on("right", 2), on("right", 3), on("right", null)], rooms: [room], w: 82, d: 60 }), b = f.boxes; clear(b); inside(b, f.rooms[0]!);
    // Back wall: towards the warehouse's right side. Right wall: from the back towards the road.
    expect(b[0]!.z).toBeGreaterThan(b[1]!.z); expect(b[1]!.z).toBeGreaterThan(b[2]!.z); expect(b[3]!.x).toBeLessThan(b[4]!.x); expect(b[4]!.x).toBeLessThan(b[5]!.x);
    expect(Math.hypot(b[3]!.x - b[2]!.x, b[3]!.z - b[2]!.z)).toBeLessThan(4); expect(b[5]!.x).toBeLessThan(-30); expect(Math.abs(b[6]!.x)).toBeLessThan(2); for (const x of b) expect(Math.max(x.w, x.d)).toBeGreaterThan(2);
  });
  it("puts the corridor in the middle, from the entrance to the back, clear of the walls and of loose panels", () => {
    const area = { x: 0, z: 0, w: ZONE.width - 0.6, d: ZONE.depth - 0.6 }, center = (l: Box[]) => [l.reduce((a, b) => a + b.x, 0) / l.length, l.reduce((a, b) => a + b.z, 0) / l.length] as [number, number];
    for (const n of [1, 4, 20]) {
      const items = [null, ...PLACEMENTS].flatMap((wall) => Array.from({ length: n }, (_, i) => ({ wall, position: wall && i + 1 }))), all = stand(area, items), of = (p: string) => all.filter((_, i) => items[i]!.wall === p); expect(all).toHaveLength(items.length); for (const b of all) for (const v of Object.values(b)) expect(Number.isFinite(v)).toBe(true); clear(all); inside(all, area);
      // Front is nearest to the round-about (+x), left is the Batch house side (+z).
      const [f, c, b, l, r] = ["front", "center", "back", "left", "right"].map((p) => center(of(`corridor_${p}`))) as [number, number][]; expect(f![0]).toBeGreaterThan(c![0]); expect(c![0]).toBeGreaterThan(b![0]); expect(l![1]).toBeGreaterThan(c![1]); expect(c![1]).toBeGreaterThan(r![1]); expect(l![1]).toBeLessThan(center(of("left"))[1]); expect(r![1]).toBeGreaterThan(center(of("right"))[1]);
    }
    // Coming from the entrance, the Batch house side is on the left hand, so 1 stands there.
    for (const p of CORRIDOR) { const [rx, rz] = RIGHTWARD[p], at = stand(area, [3, 1, 2].map((position) => ({ wall: p, position }))).map((b) => b.x * rx + b.z * rz); expect(at[1]!).toBeLessThan(at[2]!); expect(at[2]!).toBeLessThan(at[0]!); }
    expect(RIGHTWARD.corridor_front[1]).toBe(-OUTWARD.left[1]);
  });
  it("draws rooms in the corridor next to rooms on the walls", () => {
    const room = (wall: MapRoom["wall"], k = 1): MapRoom => ({ _id: `${wall}${k}`, name: `${wall}${k}`, building: "UTB", buildingName: "U", zone: "Y1", levelM: 0, wall, revision: 0 });
    for (const rooms of [[room("corridor_center")], [room("corridor_left"), room("corridor_right"), room("front")], PLACEMENTS.flatMap((p) => [room(p), room(p, 2)])]) {
      const items = [...rooms.map((r) => r._id), null].flatMap((roomId) => [null, ...PLACEMENTS].map((wall) => ({ roomId, wall, position: wall && 1 }))), f = furnish({ items, rooms }); expect(f.boxes).toHaveLength(items.length); expect(f.corridor).not.toBeNull(); clear(f.rooms.map((r) => ({ ...r, h: 1 }))); clear(f.boxes); inside(f.boxes, { x: 0, z: 0, w: ZONE.width, d: ZONE.depth });
      for (const r of f.rooms) { expect(Math.min(r.w, r.d)).toBeGreaterThan(rooms.length > 9 ? 0.1 : 1); items.forEach((i, n) => { if (i.roomId === r.room._id) inside([f.boxes[n]!], r); else expect(apart(f.boxes[n]!, r)).toBe(true); }); }
    }
    expect(furnish({ items: [{ roomId: null, wall: "front", position: 1 }], rooms: [room("back")] }).corridor).toBeNull();
  });
  it("draws the MCC room of the Batch house along the whole right wall, and the room on the front wall next to it", () => {
    const room = (_id: string, wall: MapRoom["wall"]): MapRoom => ({ _id, name: _id, building: "BAH", buildingName: "B", zone: null, levelM: 12, wall, revision: 0 }), on = (id: string, wall: MapItem["wall"], position: number | null, roomId: string | null) => ({ ...item(id, "BAH", null, 12), wall, position, roomId });
    const s = siteLayout({ missing: 0, rooms: [room("cpc", "front"), room("mcc", "right")], buildings: [{ code: "BAH", name: "Batch house", zones: [], levels: [12, 0] }], items: [on("3", "left", 1, "mcc"), on("2", "left", 2, "mcc"), on("5", "right", 1, "mcc"), on("4", "right", 2, "mcc"), on("1", "right", 3, "mcc"), on("UDP", "front", null, "cpc"), on("DP.3", "front", null, null)] });
    const c = s.cells.find((e) => e.id === "BAH|none|12")!, f = furnish(c), [mcc, cpc] = ["mcc", "cpc"].map((id) => f.rooms.find((r) => r.room._id === id)!) as [typeof f.rooms[0], typeof f.rooms[0]]; expect(c.ways?.right).toBe(true); expect(s.cells.find((e) => e.id === "BAH|none|0")!.ways?.right).toBeUndefined();
    // From the back wall to the front wall, and in the right corner of the front wall the other room begins.
    expect(mcc.w).toBeGreaterThan(c.w - 1); expect(mcc.z - mcc.d / 2).toBeLessThan(-c.d / 2 + 0.6); const gap = cpc.z - cpc.d / 2 - (mcc.z + mcc.d / 2); expect(gap).toBeGreaterThan(0); expect(gap).toBeLessThan(0.5);
    clear(f.boxes); inside(f.boxes.slice(0, 5), mcc); inside([f.boxes[5]!], cpc); for (const r of f.rooms) expect(apart(f.boxes[6]!, r)).toBe(true); expect(f.boxes[6]!.z).toBeGreaterThan(cpc.z);
  });
  it("keeps all boxes inside their zone", () => {
    for (const n of [1, 2, 24, 150]) { const all = boxes(n); expect(all).toHaveLength(n); for (const b of all) { expect(Math.abs(b.x) + b.w / 2).toBeLessThanOrEqual(ZONE.width / 2); expect(Math.abs(b.z) + b.d / 2).toBeLessThanOrEqual(ZONE.depth / 2); } }
  });
});
