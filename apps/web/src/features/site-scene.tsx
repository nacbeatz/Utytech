import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Minus, Move, Pencil, Plus, Rotate3d, RotateCcw, RotateCw, Maximize } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Link } from "react-router";
import { DropdownMenu } from "radix-ui";
import { DirectionSwitch, useDirections } from "./directions.tsx";
import { useTheme } from "@/hooks/index.ts";
import { wallBearing, WALLS, type Wall } from "@utilitytech/shared/types";
import { cn, Notice } from "@/components/ui.tsx";
import { equipmentUrl, levelText } from "@/components/records.tsx";
import { floorsOf, key, furnish, OUTWARD, places, shortName, siteLayout, zoneTitle, type Block, type Cell, type SiteMap, type Spot } from "./site-layout.ts";

const ROOM_HEIGHT = 2.6, /** Far enough to see the whole site on a phone. */ FAR = 1200;
interface Label { id: string; text: string; at: THREE.Vector3; /** The whole name. A phone shows the short one, "text", instead. */ full?: string; building?: string; item?: string; position?: number | null; /** A numbered place on the ground floor plan. */ place?: number; /** Marks a height, so it may not move. */ fixed?: boolean; /** Metres across. The name lies on this area, and shows only when there is room for it. */ span?: number }
interface Stage { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; scene: THREE.Scene; content: THREE.Group; draw: () => void; fit: (points: THREE.Vector3[], from?: THREE.Vector3) => void }
/** All buildings are seen as in the site picture, from the Batch house end. One building is seen from the road, so its zones read from left to right like the table. */
const HOME = new THREE.Vector3(0.62, 0.72, 1).normalize(), SIDE = new THREE.Vector3(1, 0.6, 0.45).normalize(), ABOVE = new THREE.Vector3(0.35, 1.5, 0.75).normalize();
/** Neighbouring buildings carry their names at different places, so each name is nearest to its own roof. */
const anchor = (b: Block, all: Block[]) => { const row = all.filter((x) => x.zones.length), end = !b.zones.length ? 0 : Math.sign(row.filter((x) => x.min[0] < b.min[0]).length - (row.length - 1) / 2); return new THREE.Vector3((b.min[0] + b.max[0]) / 2 + end * (b.max[0] - b.min[0]) / 2, b.max[1] + (end ? 0 : b.zones.length ? 2 : 7), b.min[2] + (b.max[2] - b.min[2]) * (end || !b.zones.length ? 0.5 : 0.25)); };
const NEAR = [0, 6, -6, 12, -12], STEPS = [0, ...Array.from({ length: 20 }, (_, i) => [(i + 1) * 4, (i + 1) * -4]).flat()];
const clear = (g: THREE.Group) => { g.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); if (m.material) for (const x of [m.material].flat()) x.dispose(); if (o instanceof THREE.InstancedMesh) o.dispose(); }); g.clear(); };

/** A dropdown list in the corner of the picture. It stays open, so several entries can be ticked. Nothing ticked means all. */
function Choose<T extends string | number>({ label, all, many, options, chosen, onChange }: { label: string; all: string; many: string; options: { value: T; text: string; short?: string }[]; chosen: T[]; onChange: (v: T[]) => void }) {
  const one = chosen.length === 1 ? options.find((o) => o.value === chosen[0]) : null, text = one ? one.text : chosen.length ? `${chosen.length} ${many}` : all;
  const item = (key: string, name: string, on: boolean, change: () => void) => <DropdownMenu.CheckboxItem key={key} checked={on} onCheckedChange={change} onSelect={(e) => e.preventDefault()} className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm outline-none data-[highlighted]:bg-raised"><span className="grid size-4 place-items-center"><DropdownMenu.ItemIndicator><Check aria-hidden className="size-4 text-accent" /></DropdownMenu.ItemIndicator></span>{name}</DropdownMenu.CheckboxItem>;
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger aria-label={`${label}: ${text}`} className={cn("flex min-h-11 items-center gap-1 rounded-md border bg-card/95 px-2 text-sm font-medium hover:bg-raised sm:px-3", chosen.length > 0 && "border-accent text-accent")}><Name short={one?.short ?? text} full={text} /><ChevronDown aria-hidden className="size-4" /></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} aria-label={label} className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-40 overflow-y-auto rounded-md border bg-card p-1 text-text shadow-lg">
      {item("all", all, !chosen.length, () => onChange([]))}{options.map((o) => { const on = chosen.includes(o.value); return item(String(o.value), o.text, on, () => onChange(on ? chosen.filter((v) => v !== o.value) : [...chosen, o.value])); })}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

const Name = ({ short, full }: { short: string; full?: string }) => full && full !== short ? <><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{full}</span></> : <>{short}</>;
const number = (l: Label) => l.position ? <span className="mr-1 rounded-sm bg-raised px-0.5 text-muted">{l.position}</span> : null;

export default function SiteScene({ map, focus, spot, onPick, onEdit }: { map: SiteMap; focus?: string; spot?: Spot; onPick: (s: Spot) => void; /** Given to people who may change records. */ onEdit?: (id: string) => void }) {
  const [editing, setEditing] = useState(false), change = useRef<((id: string) => void) | null>(null); change.current = editing && onEdit ? onEdit : null;
  const host = useRef<HTMLDivElement>(null), /** Names stay clear of the menu buttons. */ menus = useRef<HTMLDivElement>(null), stage = useRef<Stage | null>(null), labelEls = useRef(new Map<string, HTMLElement>()), labels = useRef<Label[]>([]), pick = useRef(onPick), light = useTheme((s) => s.light);
  const [failed, setFailed] = useState(false), [ready, setReady] = useState(false), [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const { compass, heading, name, full } = useDirections(), dial = useRef<SVGGElement>(null), bearing = useRef(0), names = useRef(full); names.current = full; bearing.current = compass ? wallBearing("front", heading!) : 0;
  pick.current = onPick;
  const { cells, blocks, conveyor, landmarks, links, paved, roundabout, parking } = useMemo(() => siteLayout(map, focus), [map, focus]), focused = blocks.find((b) => b.code === focus);
  // No building pressed means the whole site. On the Locations page the page itself chooses the building.
  const [picked, setPicked] = useState<string[]>([]), [moving, setMoving] = useState(false), pickKey = picked.join(), part = !!focused || picked.length > 0;
  const shown = useMemo(() => focused ? [focused] : picked.length ? blocks.filter((b) => picked.includes(b.code)) : blocks, [blocks, focused, pickKey]);
  // No floor pressed means all floors. The floor chosen in the table is always drawn.
  const [pressed, setPressed] = useState<number[]>([]), floors = floorsOf(blocks, part ? shown : []), wanted = pressed.filter((l) => floors.includes(l)), layers = wanted.length && spot?.level && spot.level !== "none" ? [...new Set([...wanted, Number(spot.level)])] : wanted, layerKey = layers.join();
  const visible = useMemo(() => cells.filter((c) => shown.some((b) => b.code === c.building) && (!layers.length || layers.includes(c.level))), [cells, shown, layerKey]);
  // A tower is seen on every level that it passes.
  const towers = useMemo(() => cells.flatMap((c) => { const t = c.tower, r = t && shown.some((b) => b.code === c.building) && (!layers.length || layers.some((l) => l >= c.level && l <= t.top)) ? furnish(c).tower : null; return t && r ? [{ c, name: t.name, x: c.x + r.x, z: c.z + r.z, w: r.w, d: r.d, h: t.top - c.level }] : []; }), [cells, shown, layerKey]);
  const square = useMemo(() => spot?.zone && spot.level ? visible.find((c) => c.building === spot.building && key(c.zone) === spot.zone && key(c.level) === spot.level) : undefined, [visible, spot?.building, spot?.zone, spot?.level]);
  labels.current = useMemo((): Label[] => {
    // The numbers of the ground floor plan, on that floor. They cannot move, so zone names go round them. Names of rooms and panels come before them.
    const named = layers.length > 0 || !!square, numbers = (square ? square.level === 0 : layers.length ? layers.includes(0) : !!focused) ? places.filter((p) => shown.some((b) => b.code === p.building)).map((p): Label => ({ id: `p${p.n}`, text: String(p.n), place: p.n, fixed: true, at: new THREE.Vector3(p.x, 0.2, p.z) })) : [];
    return [...(named ? [] : numbers), ...(focused ? [...focused.zones.map((z): Label => ({ id: `z${z.name}`, text: zoneTitle(focused.code, z.name), at: new THREE.Vector3(z.label[0], focused.min[1], z.label[1]) })), ...focused.levels.map((l): Label => ({ id: `l${l}`, text: `${levelText(l)} m`, fixed: true, at: new THREE.Vector3(focused.max[0], l, focused.max[2] + 4) }))]
      : [...shown.map((b): Label => ({ id: b.code, text: shortName(b), full: b.name, building: b.code, at: layers.length ? new THREE.Vector3((b.min[0] + b.max[0]) / 2, layers[0]!, b.max[2] + 1) : anchor(b, shown) })), ...(!part && !layers.length ? [...landmarks.map((l, i): Label => ({ id: `m${i}`, text: l.short, full: l.name, fixed: true, span: Math.hypot(l.w, l.d), at: new THREE.Vector3(l.x, 0, l.z) })), ...(roundabout ? [{ id: "roundabout", text: "Round-about", fixed: true, span: 24, at: new THREE.Vector3(roundabout.x, 0, roundabout.z) }] : []), ...(parking ? [{ id: "parking", text: "P", full: "Truck parking", fixed: true, span: 24, at: new THREE.Vector3(parking.x, 0, parking.z) }] : [])] : [])]),
    ...(layers.length || square ? (square ? [square] : visible).flatMap((c) => { const f = furnish(c); return [
      ...(f.corridor ? [{ id: `k${c.id}`, text: "Corridor", at: new THREE.Vector3(c.x + f.corridor.x + f.corridor.w / 2, c.level + 0.1, c.z + f.corridor.z) } satisfies Label] : []),
      ...f.rooms.map((r): Label => { const [x, z] = OUTWARD[r.room.wall]; return { id: `r${r.room._id}`, text: r.room.name, at: new THREE.Vector3(c.x + r.x + x * r.w / 2, c.level + ROOM_HEIGHT + 0.6, c.z + r.z + z * r.d / 2) }; }),
      ...f.boxes.map((b, n): Label => ({ id: `i${c.items[n]!._id}`, text: c.items[n]!.equipmentId, item: c.items[n]!.equipmentId, position: c.items[n]!.position, at: new THREE.Vector3(c.x + b.x, c.level + b.h * 1.25, c.z + b.z) })),
    ]; }) : []),
    ...(focused || layers.length || square ? towers.filter((t) => !square || t.c === square).map((t): Label => ({ id: `t${t.c.id}`, text: t.name, at: new THREE.Vector3(t.x, t.c.level + t.h + 0.6, t.z) })) : []),
    ...(named ? numbers : []),
  ]; }, [shown, focused, part, landmarks, roundabout, parking, visible, towers, square, layerKey]);

  // One renderer per view. It draws only when something changed, so an open page costs no power.
  useEffect(() => {
    const el = host.current!; let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); el.prepend(renderer.domElement);
    const canvas = renderer.domElement, camera = new THREE.PerspectiveCamera(32, 1, 1, 3000), scene = new THREE.Scene(), content = new THREE.Group(), controls = new OrbitControls(camera, canvas);
    canvas.setAttribute("aria-hidden", "true"); scene.add(content, new THREE.HemisphereLight(0xffffff, 0x8899bb, 2.2)); const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(30, 60, 40); scene.add(sun);
    // The wheel and an upward swipe keep scrolling the page. Sideways drags turn the model, pinching zooms (a trackpad pinch arrives as Ctrl + wheel).
    controls.minDistance = 12; controls.maxDistance = FAR; controls.maxPolarAngle = Math.PI / 2 - 0.04; controls.minPolarAngle = 0.1; canvas.style.touchAction = "pan-y"; canvas.style.display = "block";
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); }; el.addEventListener("wheel", wheel, true);
    let frame = 0, last: THREE.Vector3[] | null = null, move = 0;
    const paint = () => {
      frame = 0; renderer.render(scene, camera);
      // The dial turns with the model. Its top is north, or the front wall.
      const fx = controls.target.x - camera.position.x, fz = controls.target.z - camera.position.z, angle = THREE.MathUtils.radToDeg(Math.atan2(-fz, fx)) - bearing.current;
      if (dial.current) { dial.current.setAttribute("transform", `rotate(${angle})`); for (const t of dial.current.querySelectorAll("text")) t.setAttribute("transform", `rotate(${-angle} ${t.getAttribute("x")} ${t.getAttribute("y")})`); }
      const w = el.clientWidth, h = el.clientHeight, taken: [number, number, number, number][] = [[0, h - 76, 76, h], [w - (menus.current?.offsetWidth ?? 0) - 12, 0, w, 56]], v = new THREE.Vector3();
      for (const l of labels.current) {
        const tag = labelEls.current.get(l.id); if (!tag) continue;
        v.copy(l.at).project(camera); const tw = tag.offsetWidth, th = tag.offsetHeight, room = !l.span || l.span * h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.distanceTo(l.at)) > tw * 0.7, inside = room && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.2;
        const x = Math.min(Math.max((v.x + 1) / 2 * w - tw / 2, 2), w - tw - 2), fits = (y: number) => y >= 2 && y + th <= h - 2 && !taken.some(([a, b, c, d]) => x < c && x + tw > a && y < d && y + th > b);
        // A name that would cover another one moves up or down, as little as possible.
        const base = Math.min(Math.max((1 - v.y) / 2 * h - th / 2, 2), h - th - 2), y = (l.item ? NEAR : l.fixed ? [0] : STEPS).map((d) => base - d).find(fits) ?? base, free = inside && fits(y);
        if (free) taken.push([x, y, x + tw, y + th]);
        tag.style.transform = `translate(${x}px, ${y}px)`; tag.style.visibility = free ? "visible" : "hidden";
      }
    };
    const draw = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const fit = (points: THREE.Vector3[], view?: THREE.Vector3) => {
      last = points; cancelAnimationFrame(move);
      const target = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3()), dir = view || camera.position.lengthSq() === 0 ? (view ?? HOME).clone() : camera.position.clone().sub(controls.target).normalize(), right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      // Centre what is seen, then move back until every corner is inside the picture.
      let distance = 1;
      for (let round = 0; round < 4; round++) {
        const seen = points.map((q) => { const c = q.clone().sub(target); return { x: c.dot(right), y: c.dot(up), depth: c.dot(dir) }; });
        distance = Math.max(1, ...seen.map((c) => c.depth + Math.max(Math.abs(c.x) / (tan * camera.aspect), Math.abs(c.y) / tan)));
        const mid = (k: "x" | "y") => { const a = seen.map((c) => c[k] / Math.max(1, distance - c.depth)); return (Math.min(...a) + Math.max(...a)) / 2 * distance; };
        if (round < 3) target.addScaledVector(right, mid("x")).addScaledVector(up, mid("y"));
      }
      const to = target.clone().addScaledVector(dir, distance * 1.1), from = camera.position.clone(), old = controls.target.clone(), start = performance.now(), still = matchMedia("(prefers-reduced-motion: reduce)").matches || from.lengthSq() === 0;
      const step = (now: number) => { const p = still ? 1 : Math.min(1, Math.max(0, now - start) / 450), k = 1 - (1 - p) ** 3; camera.position.lerpVectors(from, to, k); controls.target.lerpVectors(old, target, k); controls.update(); draw(); if (p < 1) move = requestAnimationFrame(step); };
      step(start);
    };
    const size = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); if (last) fit(last); else draw(); });
    size.observe(el); controls.addEventListener("change", draw); controls.addEventListener("start", () => cancelAnimationFrame(move));

    const ray = new THREE.Raycaster(), hit = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera); return { r, found: ray.intersectObjects(content.children, false).find((x) => (x.object.userData.cell as Cell | undefined)?.items.length) }; };
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
    const onMove = (e: PointerEvent) => {
      if (e.buttons || e.pointerType === "touch") return setTip(null);
      const { r, found } = hit(e), c = found?.object.userData.cell as Cell | undefined; canvas.style.cursor = c ? "pointer" : "grab";
      const item = c && found!.instanceId !== undefined ? c.items[found!.instanceId] : null;
      setTip(c ? { x: e.clientX - r.left, y: e.clientY - r.top, text: item ? `${item.equipmentId}${item.place ? `, ${item.place}` : ""}${item.wall ? `, ${names.current(item.wall)}` : ""}` : `${c.name}, ${c.zone ?? "zone not recorded"}, ${levelText(c.level)} m: ${c.items.length} ${c.items.length === 1 ? "item" : "items"}` } : null);
    };
    const onUp = (e: PointerEvent) => { const d = down; down = null; if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 6) return; const found = hit(e).found, c = found?.object.userData.cell as Cell | undefined, item = c && found!.instanceId !== undefined ? c.items[found!.instanceId] : null; if (item && change.current) change.current(item._id); else if (c) pick.current({ building: c.building, zone: key(c.zone), level: key(c.level) }); };
    const onLeave = () => setTip(null);
    canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointermove", onMove); canvas.addEventListener("pointerup", onUp); canvas.addEventListener("pointerleave", onLeave);
    stage.current = { renderer, camera, controls, scene, content, draw, fit };
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(move); size.disconnect(); el.removeEventListener("wheel", wheel, true); controls.dispose(); clear(content); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); stage.current = null; };
  }, []);

  useEffect(() => {
    const s = stage.current; if (!s) return;
    const css = getComputedStyle(document.documentElement), color = (n: string) => new THREE.Color(css.getPropertyValue(n).trim());
    const line = color("--line"), muted = color("--muted"), accent = color("--accent"), ok = color("--ok"), plate = color("--raised"), warn = color("--warn");
    clear(s.content);
    const cube = new THREE.BoxGeometry(1, 1, 1), m = new THREE.Matrix4();
    // Floors above the chosen square would hide it.
    const over = (c: Cell) => !!square && c.level > square.level;
    for (const c of visible) {
      const chosen = spot?.building === c.building && spot.zone === key(c.zone) && spot.level === key(c.level), full = c.items.length + c.rooms.length > 0, plan = furnish(c), slab = new THREE.BoxGeometry(c.w - 0.4, 0.3, c.d - 0.4);
      const floor = new THREE.Mesh(slab, new THREE.MeshLambertMaterial({ color: chosen ? accent : plate, transparent: true, opacity: chosen ? 0.45 : over(c) ? 0.05 : full ? 0.7 : 0.12, depthWrite: false }));
      floor.position.set(c.x, c.level - 0.15, c.z); floor.userData.cell = c;
      const rim = new THREE.LineSegments(new THREE.EdgesGeometry(slab), new THREE.LineBasicMaterial({ color: chosen ? accent : full ? muted : line }));
      rim.position.copy(floor.position); if (!c.whole || chosen) s.content.add(floor, rim);
      // The corridor is drawn once something stands in it.
      if (plan.corridor && !over(c)) { const k = plan.corridor, strip = new THREE.Mesh(new THREE.BoxGeometry(k.w, 0.08, k.d), new THREE.MeshLambertMaterial({ color: muted, transparent: true, opacity: 0.35, depthWrite: false })); strip.position.set(c.x + k.x, c.level + 0.04, c.z + k.z); s.content.add(strip); }
      for (const r of plan.rooms) {
        const shape = new THREE.BoxGeometry(r.w, ROOM_HEIGHT, r.d), faint = over(c), walls = new THREE.Mesh(shape, new THREE.MeshLambertMaterial({ color: ok, transparent: true, opacity: faint ? 0.02 : 0.1, depthWrite: false })), edge = new THREE.LineSegments(new THREE.EdgesGeometry(shape), new THREE.LineBasicMaterial({ color: ok, transparent: true, opacity: faint ? 0.15 : 0.8 }));
        for (const o of [walls, edge]) { o.position.set(c.x + r.x, c.level + ROOM_HEIGHT / 2, c.z + r.z); s.content.add(o); }
      }
      if (!c.items.length) continue;
      const items = new THREE.InstancedMesh(cube.clone(), over(c) ? new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.12, depthWrite: false }) : new THREE.MeshLambertMaterial(), c.items.length);
      // With a floor chosen, the boxes on the other floors step back.
      plan.boxes.forEach((b, i) => { items.setMatrixAt(i, m.makeScale(b.w, b.h, b.d).setPosition(c.x + b.x, c.level + b.h / 2, c.z + b.z)); items.setColorAt(i, c.items[i]!.verified ? ok : spot?.zone && !chosen ? muted : accent); });
      items.computeBoundingSphere(); items.userData.cell = c; s.content.add(items);
      // A low strip shows each wall that has panels.
      for (const w of WALLS) if (c.items.some((i) => i.wall === w && !i.roomId) && !c.rooms.some((r) => r.wall === w)) { const [x, z] = OUTWARD[w], strip = new THREE.Mesh(new THREE.BoxGeometry(x ? 0.15 : c.w - 0.4, 1.2, x ? c.d - 0.4 : 0.15), new THREE.MeshLambertMaterial({ color: muted, transparent: true, opacity: 0.45, depthWrite: false })); strip.position.set(c.x + x * (c.w / 2 - 0.25), c.level + 0.6, c.z + z * (c.d / 2 - 0.25)); s.content.add(strip); }
    }
    cube.dispose();
    for (const t of towers) {
      const shape = new THREE.BoxGeometry(t.w, t.h, t.d), body = new THREE.Mesh(shape, new THREE.MeshLambertMaterial({ color: muted, transparent: true, opacity: square ? 0.15 : 0.35, depthWrite: false })), edge = new THREE.LineSegments(new THREE.EdgesGeometry(shape), new THREE.LineBasicMaterial({ color: muted }));
      for (const o of [body, edge]) { o.position.set(t.x, t.c.level + t.h / 2, t.z); s.content.add(o); }
    }
    // Corner posts tie the floors of one building together.
    for (const b of layers.length ? [] : shown) {
      const x = [b.min[0] + 0.2, b.max[0] - 0.2], z = [b.min[2] + 0.2, b.max[2] - 0.2], y = b.levels, top = Math.max(...y) + (y.length > 1 ? 0 : 2.5);
      const posts = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(x.flatMap((px) => z.flatMap((pz) => [new THREE.Vector3(px, Math.min(0, ...y), pz), new THREE.Vector3(px, top, pz)]))), new THREE.LineBasicMaterial({ color: muted, transparent: true, opacity: 0.8 }));
      s.content.add(posts);
    }
    if (!focused && !layers.length && conveyor && ["BAH", "UTB"].every((c) => shown.some((b) => b.code === c))) {
      // Steps between the Batch house and Utility, as in the site picture.
      const a = new THREE.Vector3(...conveyor.from), b = new THREE.Vector3(...conveyor.to), n = 9, step = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 0.5, a.distanceTo(b) / n * 0.8), new THREE.MeshLambertMaterial({ color: muted }), n), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(a.x - b.x, a.z - b.z));
      for (let i = 0; i < n; i++) step.setMatrixAt(i, m.compose(a.clone().lerp(b, (i + 0.5) / n), q, new THREE.Vector3(1, 1, 1)));
      step.computeBoundingSphere(); s.content.add(step);
    }
    if (!part) {
      // The ground plan. The other buildings on it stay flat, because no document gives their height.
      const flat = (g: THREE.BufferGeometry, x: number, z: number, tint: THREE.Color, opacity: number, y = 0) => { const o = new THREE.Mesh(g.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })); o.position.set(x, y, z); s.content.add(o); return o; };
      for (const r of paved) flat(new THREE.PlaneGeometry(r.w, r.d), r.x, r.z, line, 0.6, -0.3);
      if (roundabout) flat(new THREE.RingGeometry(4, 7, 32), roundabout.x, roundabout.z, line, 1, -0.3);
      for (const r of [...landmarks, ...links]) { const g = new THREE.PlaneGeometry(r.w, r.d), rim = new THREE.LineSegments(new THREE.EdgesGeometry(g).rotateX(-Math.PI / 2), new THREE.LineBasicMaterial({ color: warn, transparent: true, opacity: 0.7 })); rim.position.copy(flat(g, r.x, r.z, warn, 0.22, -0.2).position); s.content.add(rim); }
    }
    s.draw(); setReady(true);
  }, [visible, towers, square, shown, part, conveyor, landmarks, links, paved, roundabout, focused, spot?.building, spot?.zone, spot?.level, light]);

  const view = () => { const all = cells.filter((c) => shown.some((b) => b.code === c.building)), flat = part ? [] : [...landmarks, ...(roundabout ? [{ ...roundabout, d: 14 }] : [])]; return [...all.flatMap((c) => [-1, 1].flatMap((i) => [-1, 1].map((j) => new THREE.Vector3(c.x + i * c.w / 2, c.level + (focused ? 0 : 6), c.z + j * c.d / 2)))), ...flat.flatMap((l) => [-1, 1].map((j) => new THREE.Vector3(l.x, 0, l.z + j * l.d / 2)))]; };
  // With floors pressed, look down on the part of them that has equipment.
  const close = () => { const halls = new Set(shown.filter((b) => b.zones.length).map((b) => b.code)), all = visible.filter((c) => layers.includes(c.level)), main = all.filter((c) => halls.has(c.building)), own = main.length ? main : all, full = own.filter((c) => c.items.length + c.rooms.length); return (full.length ? full : own).flatMap(inside); };
  const around = (c: Cell) => [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [0, 3].map((y) => new THREE.Vector3(c.x + i * c.w / 2, c.level + y, c.z + j * c.d / 2))));
  /** Where the equipment and rooms of a square are, with some floor around them. An empty square is seen whole. */
  const inside = (c: Cell) => { const f = furnish(c), all = [...f.boxes, ...f.rooms]; return all.length ? all.flatMap((r) => [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [0, 3].map((y) => new THREE.Vector3(c.x + THREE.MathUtils.clamp(r.x + i * (r.w / 2 + 4), -c.w / 2, c.w / 2), c.level + y, c.z + THREE.MathUtils.clamp(r.z + j * (r.d / 2 + 4), -c.d / 2, c.d / 2)))))) : around(c); };
  const look = () => { const near = layers.length ? close() : []; if (blocks.length) stage.current?.fit(near.length ? near : view(), near.length ? ABOVE : focused?.zones.length ? SIDE : HOME); };
  // A chosen square fills the picture; "Whole view" goes back to the building.
  useEffect(() => { if (square) stage.current?.fit(inside(square), ABOVE); else look(); }, [shown, wanted.join(), square?.id]);
  useEffect(() => stage.current?.draw(), [compass, heading, editing]);
  /** The same part of the model, seen by someone who stands on that side. */
  const stand = (w: Wall) => { const near = square ? inside(square) : layers.length ? close() : [], [x, z] = OUTWARD[w]; if (blocks.length) stage.current?.fit(near.length ? near : view(), new THREE.Vector3(x, near.length ? 1.1 : 0.55, z).normalize()); };
  // Dragging turns the model, or moves it. While moving, a finger on the picture no longer scrolls the page.
  useEffect(() => { const s = stage.current; if (!s) return; s.controls.mouseButtons.LEFT = moving ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; s.controls.touches.ONE = moving ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE; s.renderer.domElement.style.touchAction = moving ? "none" : "pan-y"; }, [moving]);
  const shift = (right: number, up: number) => { const s = stage.current; if (!s) return; const d = s.camera.position.distanceTo(s.controls.target) * 0.1, v = new THREE.Vector3(-right * d, -up * d, 0).applyQuaternion(s.camera.quaternion); s.camera.position.add(v); s.controls.target.add(v); s.controls.update(); s.draw(); };
  const zoom = (f: number) => { const s = stage.current; if (!s) return; const d = s.camera.position.clone().sub(s.controls.target); s.camera.position.copy(s.controls.target).addScaledVector(d, THREE.MathUtils.clamp(d.length() * f, 12, FAR) / d.length()); s.controls.update(); s.draw(); };
  const turn = (a: number) => { const s = stage.current; if (!s) return; s.camera.position.sub(s.controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), a).add(s.controls.target); s.controls.update(); s.draw(); };

  if (failed) return <Notice>This browser cannot show the 3D model. The Locations page has the same information as a table.</Notice>;
  const floorButton = (on: boolean) => cn("min-h-11 min-w-12 rounded-md border bg-card px-2 font-mono sm:px-3 text-sm font-medium hover:bg-raised", on && "border-accent bg-raised text-accent");
  return (
    <div>
      <div className="relative">
      <div ref={host} role="group" aria-label="3D model of the buildings" data-testid="site-model" data-ready={ready} className="relative h-96 overflow-hidden rounded-md border bg-bg sm:h-[max(32rem,min(70dvh,52rem))]">
        {labels.current.map((l) => l.building
          ? <button key={l.id} type="button" ref={(e) => { if (e) labelEls.current.set(l.id, e); else labelEls.current.delete(l.id); }} aria-label={`3D model: ${l.full ?? l.text}`} title={l.full} onClick={() => onPick({ building: l.building! })} className="absolute left-0 top-0 min-h-6 whitespace-nowrap rounded border bg-card/90 px-1.5 text-xs font-semibold hover:border-accent hover:text-accent"><Name short={l.text} full={l.full} /></button>
          : l.item && editing && onEdit ? <button key={l.id} type="button" ref={(e) => { if (e) labelEls.current.set(l.id, e); else labelEls.current.delete(l.id); }} aria-label={`Edit ${l.text}`} onClick={() => onEdit(l.id.slice(1))} className="absolute left-0 top-0 whitespace-nowrap rounded border border-dashed border-accent bg-card/90 px-1 font-mono text-[11px] leading-5 text-accent hover:bg-raised">{number(l)}{l.text}</button>
          : l.item ? <Link key={l.id} to={equipmentUrl(l.item)} ref={(e) => { if (e) labelEls.current.set(l.id, e); else labelEls.current.delete(l.id); }} className="absolute left-0 top-0 whitespace-nowrap rounded bg-card/85 px-1 font-mono text-[11px] leading-5 text-text hover:text-accent hover:underline">{number(l)}{l.text}</Link>
          : l.place ? <span key={l.id} aria-hidden title={places[l.place - 1]!.name} ref={(e) => { if (e) labelEls.current.set(l.id, e); else labelEls.current.delete(l.id); }} className="pointer-events-none absolute left-0 top-0 grid size-5 place-items-center rounded-full border border-ok bg-card text-[11px] font-semibold text-ok">{l.place}</span>
          : <span key={l.id} aria-hidden ref={(e) => { if (e) labelEls.current.set(l.id, e); else labelEls.current.delete(l.id); }} className="pointer-events-none absolute left-0 top-0 whitespace-nowrap font-mono text-xs text-muted"><Name short={l.text} full={l.full} /></span>)}
        <svg aria-hidden viewBox="-32 -32 64 64" className="pointer-events-none absolute bottom-2 left-2 size-16"><circle r="30" className="fill-card/80 stroke-line" /><g ref={dial}><path d="M0 -14 L4 0 L0 -3 L-4 0 Z" className="fill-accent" />
          {(compass ? ["N", "E", "S", "W"] : ["F", "L", "B", "R"]).map((l, i) => { const x = [0, 21, 0, -21][i], y = [-21, 0, 21, 0][i]; return <text key={l} x={x} y={y} textAnchor="middle" dominantBaseline="central" className={cn("text-[11px] font-semibold", i ? "fill-muted" : "fill-accent")}>{l}</text>; })}</g></svg>
        {tip && <div className="pointer-events-none absolute z-10 max-w-56 rounded border bg-card px-2 py-1 text-xs shadow-lg" style={{ left: Math.max(4, Math.min(tip.x + 12, (host.current?.clientWidth ?? 0) - 228)), top: tip.y > 60 ? tip.y - 44 : tip.y + 16 }}>{tip.text}</div>}
      </div>
      <div ref={menus} className="absolute right-2 top-2 z-20 flex gap-1">
        {!focused && <Choose label="Buildings" all="All buildings" many="buildings" options={blocks.map((b) => ({ value: b.code, text: b.name, short: shortName(b) }))} chosen={picked} onChange={setPicked} />}
        <Choose label="Levels" all="All levels" many="levels" options={floors.map((l) => ({ value: l, text: `${levelText(l)} m` }))} chosen={wanted} onChange={setPressed} />
      </div></div>
      <div className="mt-2 flex flex-wrap gap-1"><button type="button" aria-pressed={moving} onClick={() => setMoving(!moving)} className={cn(floorButton(moving), "flex items-center gap-2 font-sans")}>{moving ? <Move aria-hidden className="size-4" /> : <Rotate3d aria-hidden className="size-4" />}{moving ? "Drag moves" : "Drag turns"}</button>{onEdit && <button type="button" aria-pressed={editing} onClick={() => setEditing(!editing)} className={cn(floorButton(editing), "flex items-center gap-2 font-sans")}><Pencil aria-hidden className="size-4" />Edit</button>}{([["Move left", ArrowLeft, () => shift(-1, 0)], ["Move right", ArrowRight, () => shift(1, 0)], ["Move up", ArrowUp, () => shift(0, 1)], ["Move down", ArrowDown, () => shift(0, -1)], ["Turn left", RotateCw, () => turn(-Math.PI / 8)], ["Turn right", RotateCcw, () => turn(Math.PI / 8)], ["Zoom in", Plus, () => zoom(0.8)], ["Zoom out", Minus, () => zoom(1.25)], ["Whole view", Maximize, look]] as const).map(([label, Icon, go]) => <button key={label} type="button" aria-label={label} title={label} onClick={go} className="grid size-11 place-items-center rounded-md border bg-card hover:bg-raised"><Icon aria-hidden className="size-4" /></button>)}</div>
      {editing && onEdit && <p role="status" className="mt-2 text-sm">Select a panel in the picture to change its name, room, wall or corridor, position or details.{!layers.length && !square && " Choose a level first to see the names."}</p>}
      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-3"><div role="group" aria-label="See from" className="flex flex-wrap items-center gap-1"><span className="mr-1 text-sm text-muted">See from</span>{WALLS.map((w) => <button key={w} type="button" onClick={() => stand(w)} className={cn(floorButton(false), "font-sans")}>{name(w)}</button>)}</div><DirectionSwitch /></div>
      {(layers.length > 0 || square) && <p className="mt-2 text-sm text-muted">Zoom in to see more names. Select a name to open its record.</p>}
    </div>
  );
}
