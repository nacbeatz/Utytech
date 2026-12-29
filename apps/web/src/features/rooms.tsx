import { useState } from "react";
import { Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { CORRIDOR, inCorridor, POSITIONS, WALLS, type Placement } from "@utilitytech/shared/types";
import { api, patch, post, type EquipmentSummary, type Page } from "@/services/api.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { Badge, Button, Card, CardTitle, cn, Dialog, ErrorNote, Field, Input, Loading, PageTitle, Select } from "@/components/ui.tsx";
import { equipmentUrl, levelText, locationUrl } from "@/components/records.tsx";
import { countedFrom, PlaceOptions, useDirections } from "./directions.tsx";
import { byPlace, key, towerAt, zoneTitle, type MapItem, type MapRoom, type SiteMap } from "./site-layout.ts";

type Place = Pick<MapRoom, "building" | "zone" | "levelM">;
export const sameSquare = (a: { building: string | null; zone: string | null; levelM: number | null }, b: typeof a) => a.building === b.building && a.zone === b.zone && a.levelM === b.levelM;
export const placeName = (p: Place & { buildingName?: string }) => [p.buildingName ?? p.building, p.zone && `zone ${p.zone}`, `${levelText(p.levelM)} m`].filter(Boolean).join(", ");
/** adopt: the text of the documents that names this room, so its items can come along. */
type Target = { mode: "new"; at: Place; from?: { name: string; count: number } } | { mode: "edit"; room: MapRoom; count: number } | { mode: "remove"; room: MapRoom } | { mode: "panel"; room: MapRoom; wall: Placement };

function RoomForm({ map, target, onClose }: { map: SiteMap; target: Extract<Target, { mode: "new" | "edit" }>; onClose: () => void }) {
  const room = target.mode === "edit" ? target.room : null, from = target.mode === "new" ? target.from : undefined, start = room ?? (target as { at: Place }).at, fixed = target.mode === "edit" && target.count > 0;
  const buildings = map.buildings.filter((b) => b.code && b.levels.length), first = buildings.find((b) => b.code === start?.building) ?? buildings[0]!;
  const [f, setF] = useState({ name: room?.name ?? from?.name.slice(0, 120) ?? "", building: first.code!, zone: start?.zone ?? first.zones[0] ?? "", level: String(start?.levelM ?? (first.levels.includes(0) ? 0 : first.levels[0])), wall: room?.wall ?? "", reason: "" }), [adopt, setAdopt] = useState(true);
  const b = buildings.find((x) => x.code === f.building)!, tower = towerAt(f.building, f.zone || null, Number(f.level)), wall = f.wall === "behind" && !tower && room?.wall !== "behind" ? "" : f.wall, off = !f.name.trim() || !wall || (!!room && !f.reason.trim());
  const save = useAct(() => { const body = { name: f.name, building: f.building, zone: f.zone || null, levelM: Number(f.level), wall }; return room ? patch(`/rooms/${room._id}`, { ...body, revision: room.revision, reason: f.reason }) : post("/rooms", { ...body, adopt: from && adopt ? from.name : null }); }, onClose);
  return <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!off) save.mutate(undefined); }}>
    <div className="sm:col-span-2"><Field label="Room name"><Input autoFocus required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
    <Field label="Building"><Select disabled={fixed || !!from} value={f.building} onChange={(e) => { const n = buildings.find((x) => x.code === e.target.value)!; setF({ ...f, building: n.code!, zone: n.zones[0] ?? "", level: String(n.levels.includes(0) ? 0 : n.levels[0]) }); }}>{buildings.map((x) => <option key={x.code} value={x.code!}>{x.name}</option>)}</Select></Field>
    <Field label="Zone"><Select disabled={fixed || !!from || !b.zones.length} value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value })}>{b.zones.length ? b.zones.map((z) => <option key={z}>{z}</option>) : <option value="">No zones</option>}</Select></Field>
    <Field label="Level"><Select disabled={fixed || !!from} value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}>{b.levels.map((l) => <option key={l} value={String(l)}>{levelText(l)} m</option>)}</Select></Field>
    <Field label="Wall or corridor" hint="Where in the zone the room is"><Select required value={wall} onChange={(e) => setF({ ...f, wall: e.target.value })}><option value="">Choose a place</option><PlaceOptions /><optgroup label="Away from the walls"><option value="middle">Middle of the {f.zone ? "zone" : "building"}</option>{(tower || wall === "behind") && <option value="behind">Small, behind the {tower?.name.toLowerCase() ?? "middle"}, at its right side</option>}</optgroup></Select></Field>
    {fixed && <p className="text-sm text-muted sm:col-span-2">Building, zone and level stay as they are while equipment stands in this room.</p>}
    {from && <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2"><input type="checkbox" className="size-5 accent-accent" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} />Put the {from.count} {from.count === 1 ? "item" : "items"} that the documents place here in this room</label>}
    {room && <div className="sm:col-span-2"><Field label="Reason or evidence"><Input required maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field></div>}
    <div className="space-y-3 sm:col-span-2"><ErrorNote error={save.error} /><div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={off || save.isPending}>{room ? "Save changes" : "Add room"}</Button></div></div>
  </form>;
}
function RemoveForm({ room, onClose }: { room: MapRoom; onClose: () => void }) {
  const [reason, setReason] = useState(""), go = useAct(() => api(`/rooms/${room._id}`, { method: "DELETE", body: { revision: room.revision, reason } }), onClose);
  return <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) go.mutate(undefined); }}><p className="text-sm">The room disappears from the lists and the 3D model. The change log keeps a record of it.</p><Field label="Reason or evidence"><Input autoFocus required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><ErrorNote error={go.error} /><div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!reason.trim() || go.isPending}>Remove room</Button></div></form>;
}

/** Puts one panel on a wall or in the corridor of the room, wherever it was before. */
function PanelForm({ map, room, wall: first, onClose }: { map: SiteMap; room: MapRoom; wall: Placement; onClose: () => void }) {
  const [wall, setWall] = useState(first), missing = useGet<Page<EquipmentSummary>>("/equipment?location=missing&limit=200").data?.items ?? [], here = map.items.filter((i) => i.roomId === room._id), takenAt = (p: Placement) => new Map(here.filter((i) => i.wall === p && i.position).map((i) => [i.position!, i.equipmentId])), taken = takenAt(wall);
  const numbers = Array.from({ length: POSITIONS }, (_, i) => i + 1), [id, setId] = useState(""), nextFree = (p: Placement) => String(numbers.find((n) => !takenAt(p).has(n)) ?? ""), [position, setPosition] = useState(nextFree(wall)), [reason, setReason] = useState("");
  const free = here.filter((i) => i.wall !== wall), near = map.items.filter((i) => i.roomId !== room._id && sameSquare(i, room)), far = map.items.filter((i) => !sameSquare(i, room)), all = [...free, ...near, ...far, ...missing], item = all.find((i) => i._id === id), moves = !!item && !free.includes(item as MapItem) && !near.includes(item as MapItem);
  const save = useAct(() => patch(`/equipment/${id}`, { revision: item!.revision, reason, roomId: room._id, wall, position: position ? Number(position) : null }), onClose), off = !item || !reason.trim();
  const sorted = (l: { _id: string; equipmentId: string }[]) => [...l].sort((a, b) => a.equipmentId.localeCompare(b.equipmentId, undefined, { numeric: true })).map((i) => <option key={i._id} value={i._id}>{i.equipmentId}</option>);
  return <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!off) save.mutate(undefined); }}>
    <Field label="Panel" hint={moves ? `Moves it to ${placeName(room)}.` : undefined}><Select autoFocus required value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose a panel</option>{([["In this room", free], ["Same zone and level", near], ["Without a location", missing], ["Elsewhere", far]] as const).map(([label, list]) => list.length > 0 && <optgroup key={label} label={label}>{sorted([...list])}</optgroup>)}</Select></Field>
    {inCorridor(first) && <Field label="Part of the corridor" hint="Seen from the entrance"><Select value={wall} onChange={(e) => { const p = e.target.value as Placement; setWall(p); setPosition(nextFree(p)); }}><PlaceOptions corridorOnly /></Select></Field>}
    <Field label="Position" hint={countedFrom(wall)}><Select value={position} onChange={(e) => setPosition(e.target.value)}><option value="">Not known</option>{numbers.map((n) => <option key={n} value={n} disabled={taken.has(n)}>{n}{taken.has(n) ? ` (${taken.get(n)})` : ""}</option>)}</Select></Field>
    <div className="sm:col-span-2"><Field label="Reason or evidence"><Input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    <div className="space-y-3 sm:col-span-2"><ErrorNote error={save.error} /><div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={off || save.isPending}>{inCorridor(first) ? "Put in the corridor" : "Put on this wall"}</Button></div></div>
  </form>;
}

/** Place and position in a few words: "Front wall, 3" or "Corridor center, 1". */
export const wallText = (i: { wall?: Placement | null; position?: number | null }, full: (p: Placement) => string) => i.wall ? `${full(i.wall)}${i.position ? `, ${i.position}` : ""}` : null;

/** A room with its walls and corridor, and the panels on each from left to right. */
function RoomEntry({ room, items, edit, onTarget }: { room: MapRoom; items: MapItem[]; edit: boolean; onTarget: (t: Target) => void }) {
  const { name, full } = useDirections(), aisle = CORRIDOR.filter((p) => items.some((i) => i.wall === p)), on = (w: Placement | null) => items.filter((i) => i.wall === w).sort(byPlace), list = (l: MapItem[]) => <ol className="space-y-1">{l.map((i) => <li key={i._id} className="flex gap-2 text-sm"><span className="w-5 shrink-0 text-right font-mono text-muted">{i.position ?? "–"}</span><Link className="id min-w-0 break-words text-accent hover:underline" to={equipmentUrl(i.equipmentId)}>{i.equipmentId}</Link></li>)}</ol>;
  return <li className="rounded-md border bg-raised p-3" aria-label={room.name}>
    <div className="flex flex-wrap items-center gap-2"><Link className="font-medium text-accent hover:underline" to={locationUrl(room)}>{room.name}</Link><Badge tone="accent">{room.wall === "behind" ? `Behind the ${towerAt(room.building, room.zone, room.levelM)?.name.toLowerCase() ?? "middle"}, at its right side` : <>{inCorridor(room.wall) || room.wall === "middle" ? "In" : "On"} the {room.wall === "middle" ? "middle" : full(room.wall).toLowerCase()} of the {room.zone ? "zone" : "building"}</>}</Badge><span className="text-sm text-muted">{items.length} {items.length === 1 ? "item" : "items"}</span>
      {edit && <span className="ml-auto flex gap-1"><Button size="sm" aria-label={`Edit ${room.name}`} onClick={() => onTarget({ mode: "edit", room, count: items.length })}>Edit</Button>{!items.length && <Button size="sm" variant="ghost" aria-label={`Remove ${room.name}`} onClick={() => onTarget({ mode: "remove", room })}>Remove</Button>}</span>}</div>
    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{WALLS.filter((w) => edit || on(w).length).map((w) => <section key={w} aria-label={`${name(w)} wall of ${room.name}`} className="flex flex-col gap-2 rounded-md border bg-card p-2"><h4 className="text-xs font-semibold">{name(w)} wall</h4>{on(w).length ? list(on(w)) : <p className="text-xs text-muted">No panels</p>}{edit && <Button size="sm" variant="ghost" className="mt-auto self-start" aria-label={`Add a panel to the ${name(w).toLowerCase()} wall of ${room.name}`} onClick={() => onTarget({ mode: "panel", room, wall: w })}><Plus aria-hidden />Add panel</Button>}</section>)}
      {(edit || aisle.length > 0) && <section aria-label={`Corridor of ${room.name}`} className="flex flex-col gap-2 rounded-md border bg-card p-2 sm:col-span-full"><h4 className="text-xs font-semibold">Corridor</h4>{aisle.length ? <div className="flex flex-wrap gap-x-8 gap-y-3">{aisle.map((p) => <div key={p} role="group" aria-label={full(p)}><h5 className="mb-1 text-xs capitalize text-muted">{p.replace("corridor_", "")}</h5>{list(on(p))}</div>)}</div> : <p className="text-xs text-muted">No panels</p>}{edit && <Button size="sm" variant="ghost" className="mt-auto self-start" aria-label={`Add a panel to the corridor of ${room.name}`} onClick={() => onTarget({ mode: "panel", room, wall: "corridor_center" })}><Plus aria-hidden />Add panel</Button>}</section>}</div>
    {on(null).length > 0 && <div className="mt-3"><h4 className="mb-1 text-xs font-semibold">Place not known</h4>{list(on(null))}</div>}
  </li>;
}

export function RoomsPage() {
  const { data, error } = useGet<SiteMap>("/locations/map"), edit = useCan()("records:edit"), { full } = useDirections(), [target, setTarget] = useState<Target | null>(null), [params, setParams] = useSearchParams(), close = () => setTarget(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const buildings = data.buildings.filter((b) => b.code && b.levels.length), building = buildings.find((b) => b.code === params.get("building")) ?? buildings[0]!, zones: (string | null)[] = building.zones.length ? building.zones : [null];
  // Named by the documents, but not made into a room yet. "Possible: ..." is a guess in the register, not a room.
  const named = (at: Place) => { const m = new Map<string, number>(); for (const i of data.items) if (!i.roomId && i.place && sameSquare(i, at) && !/^possible\b/i.test(i.place)) m.set(i.place, (m.get(i.place) ?? 0) + 1); return [...m].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })); };
  const title = !target ? "" : target.mode === "new" ? "New room" : target.mode === "edit" ? `Edit ${target.room.name}` : target.mode === "remove" ? `Remove ${target.room.name}?` : `${target.room.name}: add to the ${inCorridor(target.wall) ? "corridor" : full(target.wall).toLowerCase()}`;
  return <>
    <PageTitle sub="The zones of each building, their rooms, and the panels on every wall and in the corridor. The 3D model shows the same.">Zones & Rooms</PageTitle>
    <div className="space-y-4">
      <nav aria-label="Buildings" className="flex flex-wrap gap-2">{buildings.map((b) => <button key={b.code} type="button" aria-pressed={b === building} onClick={() => setParams({ building: b.code! })} className={cn("min-h-11 rounded-md border bg-card px-3 text-sm font-medium hover:bg-raised", b === building && "border-accent bg-raised text-accent")}>{b.name} <span className="text-muted">{data.rooms.filter((r) => r.building === b.code).length}</span></button>)}</nav>
      {zones.map((zone) => <Card key={key(zone)}><CardTitle>{zone ? `Zone ${zoneTitle(building.code, zone)}` : building.name}</CardTitle><div className="divide-y">{building.levels.map((levelM) => {
        const at = { building: building.code!, zone, levelM }, rooms = data.rooms.filter((r) => sameSquare(r, at)), others = named(at), where = `${zone ? `${zone}, ` : ""}${levelText(levelM)} m`;
        return <section key={levelM} aria-label={`${zone ? `Zone ${zone}` : building.name}, level ${levelText(levelM)} m`} className="space-y-3 py-3"><div className="flex min-h-11 flex-wrap items-center justify-between gap-2"><h3 className="font-mono text-sm font-semibold">{levelText(levelM)} m</h3>{edit && <Button size="sm" aria-label={`Add room in ${where}`} onClick={() => setTarget({ mode: "new", at })}><Plus aria-hidden />Add room</Button>}</div>
          {rooms.length > 0 && <ul className="space-y-3">{rooms.map((r) => <RoomEntry key={r._id} room={r} items={data.items.filter((i) => i.roomId === r._id)} edit={edit} onTarget={setTarget} />)}</ul>}
          {!rooms.length && !others.length && <p className="text-sm text-muted">No rooms yet.</p>}
          {others.length > 0 && <div><h4 className="text-xs font-semibold text-muted">Named in the documents, wall not known</h4><ul>{others.map(([place, count]) => <li key={place} className="flex min-h-11 items-center justify-between gap-3 text-sm"><span className="min-w-0">{place} <span className="text-muted">{count} {count === 1 ? "item" : "items"}</span></span>{edit && <Button size="sm" variant="ghost" aria-label={`Make ${place} a room in ${where}`} onClick={() => setTarget({ mode: "new", at, from: { name: place, count } })}>Make room</Button>}</li>)}</ul></div>}
        </section>;
      })}</div></Card>)}
    </div>
    <Dialog wide={target?.mode !== "remove"} open={!!target} onClose={close} title={title}>{target && (target.mode === "remove" ? <RemoveForm room={target.room} onClose={close} /> : target.mode === "panel" ? <PanelForm map={data} room={target.room} wall={target.wall} onClose={close} /> : <RoomForm map={data} target={target} onClose={close} />)}</Dialog>
  </>;
}
