import { useState } from "react";
import { Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { useCan, useGet } from "@/hooks/index.ts";
import { Badge, Button, Card, CardTitle, cn, Empty, ErrorNote, Loading, PageTitle } from "@/components/ui.tsx";
import { equipmentUrl, levelText } from "@/components/records.tsx";
import { num } from "@/services/format.ts";
import { byPlace, hasParts, key, levelsOf, zoneTitle, zoneUse, type MapItem, type SiteMap, type Spot } from "./site-layout.ts";
import { EquipmentDialog, type FormTarget } from "./equipment-form.tsx";
import { CompassForm, PlaceOnWall, useDirections } from "./directions.tsx";
import { wallText } from "./rooms.tsx";
import { SiteModel } from "./site-model.tsx";

const ALL = "all", BESIDE = "grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]";

/** The whole site: every building with its numbers, and what stands in none of them. */
function AllPlaces({ data, onPick }: { data: SiteMap; onPick: (s: Spot) => void }) {
  const loose = data.items.filter((i) => !i.building), cell = "py-2 text-right tabular-nums";
  const rows = [...data.buildings.filter((b) => b.code), ...(loose.length ? [{ code: null, name: "Not in one of these buildings" }] : [])].map((b) => { const own = data.items.filter((i) => i.building === b.code); return { ...b, items: own.length, wall: own.filter((i) => i.wall).length, confirmed: own.filter((i) => i.verified).length }; });
  const sum = (k: "items" | "wall" | "confirmed") => num(rows.reduce((n, r) => n + r[k], 0));
  return <><div className={BESIDE}><Card><CardTitle>3D model</CardTitle><SiteModel map={data} onPick={onPick} /></Card>
    <Card><CardTitle>All places</CardTitle><table className="w-full text-sm"><caption className="sr-only">Number of items per building</caption>
      <thead><tr className="border-b text-xs text-muted"><th scope="col" className="py-2 text-left font-medium">Building</th><th scope="col" className="py-2 text-right font-medium">Items</th><th scope="col" className="py-2 text-right font-medium">Placed</th><th scope="col" className="py-2 text-right font-medium">Confirmed</th></tr></thead>
      <tbody className="divide-y">{rows.map((r) => <tr key={key(r.code)}><th scope="row" className="text-left font-medium">{r.code ? <button type="button" className="min-h-11 text-left text-accent hover:underline" onClick={() => onPick({ building: r.code! })}>{r.name}</button> : <span className="flex min-h-11 items-center">{r.name}</span>}</th><td className={cell}>{num(r.items)}</td><td className={cell}>{num(r.wall)}</td><td className={cell}>{num(r.confirmed)}</td></tr>)}</tbody>
      <tfoot><tr className="border-t font-semibold"><th scope="row" className="py-3 text-left">Total</th><td className={cell}>{sum("items")}</td><td className={cell}>{sum("wall")}</td><td className={cell}>{sum("confirmed")}</td></tr></tfoot></table></Card></div>
    {loose.length > 0 && <Card><CardTitle>Not in one of these buildings</CardTitle><ul className="divide-y border-y">{[...loose].sort(byPlace).map((i) => <li key={i._id}><Link to={equipmentUrl(i.equipmentId)} className="group flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="id text-accent group-hover:underline">{i.equipmentId}</span><Badge>{i.category}</Badge>{i.place && <span>{i.place}</span>}{i.description && <span className="w-full min-w-0 text-muted sm:w-auto">{i.description}</span>}</Link></li>)}</ul></Card>}</>;
}

export function LocationsPage() {
  const { data, error } = useGet<SiteMap>("/locations/map"), [params, setParams] = useSearchParams(), can = useCan(), { full } = useDirections(), [ticked, setTicked] = useState<string[]>([]), [form, setForm] = useState<FormTarget | null>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const wanted = params.get("building"), known = data.buildings.filter((b) => b.code), building = known.find((b) => b.code === wanted) ?? known[0], all = wanted === ALL || wanted === "none" || !building;
  const head = <><PageTitle sub={`Where the documents say each panel and machine stands. ${all ? "Choose a building." : "Choose a building, then a square."}`}>Locations</PageTitle>
    <nav aria-label="Buildings" className="mb-4 flex flex-wrap gap-2">{[...known.map((b) => ({ code: b.code!, name: b.name, count: data.items.filter((i) => i.building === b.code).length })), { code: ALL, name: "All places", count: data.items.length }].map((b) => { const on = all ? b.code === ALL : b.code === building.code; return <button key={b.code} type="button" aria-pressed={on} onClick={() => setParams({ building: b.code })} className={cn("min-h-11 rounded-md border bg-card px-3 text-sm font-medium hover:bg-raised", on && "border-accent bg-raised text-accent")}>{b.name} <span className="text-muted">{num(b.count)}</span></button>; })}</nav></>;
  const missing = data.missing > 0 && <p className="text-sm text-muted"><Link className="text-accent hover:underline" to="/equipment?location=missing">{num(data.missing)} items without a location</Link> are not on this page.</p>;
  if (all) return <>{head}<div className="space-y-4"><AllPlaces data={data} onPick={(s) => setParams({ ...s })} /><CompassForm />{missing}</div></>;
  const items = data.items.filter((i) => i.building === building.code), zone = params.get("zone"), level = params.get("level");
  const zones: (string | null)[] = [...building.zones, ...(items.some((i) => i.zone === null) ? [null] : [])], levels: (number | null)[] = [...building.levels, ...(items.some((i) => i.levelM === null) ? [null] : [])];
  const at = (z: string | null, l: number | null) => items.filter((i) => i.zone === z && i.levelM === l);
  const chosen = zone && level ? items.filter((i) => key(i.zone) === zone && key(i.levelM) === level) : null;
  const made = (z: string, l: string) => data.rooms.filter((r) => r.building === building.code && key(r.zone) === z && key(r.levelM) === l), rooms = new Map<string, MapItem[]>(zone && level ? made(zone, level).map((r) => [r.name, []]) : []);
  for (const i of chosen ?? []) { const r = i.place ?? "Room not recorded"; rooms.set(r, [...(rooms.get(r) ?? []), i]); }
  const zoneName = (z: string | null) => z ?? "Zone ?", confirmed = items.filter((i) => i.verified).length, edit = can("records:edit"), here = [building.code, zone === "none" ? null : zone, level && level !== "none" ? Number(level).toFixed(1) : null].filter(Boolean).join("-"), onWall = items.filter((i) => i.wall).length;
  const tick = (ids: string[], on: boolean) => setTicked(on ? [...new Set([...ticked, ...ids])] : ticked.filter((t) => !ids.includes(t)));
  return (
    <>{head}
      <div className="space-y-4">
        <div className={BESIDE}><Card><CardTitle>3D model</CardTitle><SiteModel map={data} focus={key(building.code)} spot={zone && level ? { building: key(building.code), zone, level } : undefined} onPick={(s: Spot) => setParams({ ...s })} /></Card>
        <div className="min-w-0 space-y-4"><Card><CardTitle>{building.name}</CardTitle>
          {!items.length && <p className="mb-3 text-sm text-warn-text">No equipment is recorded in this building yet.</p>}
          <table className="w-full table-fixed border-separate border-spacing-1 text-center text-sm">
            <caption className="sr-only">Number of items per level and zone</caption>
            <thead><tr><th scope="col" className="w-14 text-left text-xs font-medium text-muted">Level</th>{zones.map((z) => <th key={key(z)} scope="col" className="text-xs font-medium text-muted">{zoneName(z)}{zoneUse(building.code, z) && <span className="block break-words text-[0.6875rem] font-normal">{zoneUse(building.code, z)}</span>}</th>)}</tr></thead>
            <tbody>{levels.map((l) => <tr key={key(l)}><th scope="row" className="whitespace-nowrap text-left font-mono text-xs font-medium">{l === null ? "Level ?" : levelText(l)}</th>{zones.map((z) => {
              const n = at(z, l), on = key(z) === zone && key(l) === level, ok = n.filter((i) => i.verified).length;
              return <td key={key(z)} className="p-0">{n.length || made(key(z), key(l)).length ? <button type="button" aria-pressed={on} aria-label={`${z ?? "Zone not recorded"}, ${l === null ? "level not recorded" : `level ${levelText(l)} m`}: ${n.length} ${n.length === 1 ? "item" : "items"}, ${ok} confirmed on site`} onClick={() => setParams({ building: key(building.code), zone: key(z), level: key(l) })} className={cn("flex min-h-14 w-full items-center justify-center rounded-md border bg-raised text-base font-semibold hover:border-accent", on && "border-accent text-accent", n.length > 0 && ok === n.length && "text-ok-text")}>{n.length}</button> : z && l !== null && !levelsOf(building, z).includes(l) ? <span className="sr-only">No such level in this zone</span> : <span className="flex min-h-14 items-center justify-center rounded-md border border-dashed text-muted"><span aria-hidden>–</span><span className="sr-only">Nothing recorded</span></span>}</td>;
            })}</tr>)}</tbody>
          </table>
          <p className="mt-3 text-xs text-muted">Levels are in metres. {confirmed} of {items.length} confirmed on site, {onWall} placed on a wall or in the corridor.{building.zones.filter((z) => levelsOf(building, z).length < building.levels.length).map((z) => ` ${z} has only ${levelsOf(building, z).map((l) => levelText(l)).join(" and ")}.`)}{zones.includes(null) && " “Zone ?” means the documents give no zone, or only a range such as Y(1-4)."}{building.zones.filter((z) => hasParts(z, building.zones)).map((z) => ` “${z}” means that it is not recorded in which part, ${building.zones.filter((p) => p.startsWith(`${z}-`)).join(" or ")}.`)}</p>
        </Card>
        {chosen ? <Card><EquipmentDialog target={form} onClose={() => setForm(null)} /><CardTitle action={can("technical:approve") && <Button size="sm" onClick={() => setForm({ mode: "new", code: here })}><Plus aria-hidden />New equipment here</Button>}>{zone === "none" ? "Zone not recorded" : `Zone ${zoneTitle(building.code, zone!)}`}, {level === "none" ? "level not recorded" : `level ${levelText(Number(level))} m`}</CardTitle>
          {!chosen.length && !rooms.size && <Empty>Nothing is recorded here.</Empty>}
          {edit && chosen.length > 0 && <PlaceOnWall items={ticked.flatMap((t) => chosen.filter((i) => i._id === t))} onDone={() => setTicked([])} />}
          <div className="space-y-5">{[...rooms].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([room, list]) => <section key={room}><div className="mb-1 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{room}{list[0]?.room && !list[0].roomId && <span className="ml-2 font-mono text-xs font-normal text-muted">{list[0]!.room}</span>}</h3>{edit && list.length > 0 && (() => { const ids = list.map((i) => i._id), all = ids.every((i) => ticked.includes(i)); return <Button size="sm" variant="ghost" aria-label={`${all ? "Untick" : "Tick"} all in ${room}`} onClick={() => tick(ids, !all)}>{all ? "Untick all" : "Tick all"}</Button>; })()}</div>
            {!list.length && <p className="text-sm text-muted">No equipment in this room yet.</p>}<ul className="divide-y border-y">{[...list].sort(byPlace).map((i) => <li key={i._id} className="flex items-start">{edit && <label className="grid size-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" aria-label={`Tick ${i.equipmentId}`} checked={ticked.includes(i._id)} onChange={(e) => tick([i._id], e.target.checked)} className="size-5 accent-accent" /></label>}<Link to={equipmentUrl(i.equipmentId)} className="group flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="id text-accent group-hover:underline">{i.equipmentId}</span><Badge>{i.category}</Badge>{i.wall && <Badge tone="accent">{wallText(i, full)}</Badge>}{i.verified && <Badge tone="ok">Confirmed on site</Badge>}{i.description && <span className="w-full min-w-0 text-muted sm:w-auto">{i.description}</span>}</Link></li>)}</ul></section>)}</div>
        </Card> : items.length > 0 && <Empty>Choose a square to see its rooms and equipment.</Empty>}
        </div></div>
        <CompassForm />
        {missing}
      </div></>
  );
}
