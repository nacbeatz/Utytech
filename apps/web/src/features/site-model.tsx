import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Loading, Notice } from "@/components/ui.tsx";
import { useCan } from "@/hooks/index.ts";
import { EquipmentDialog, type FormTarget } from "./equipment-form.tsx";
import { places, shortName, siteLayout, type SiteMap, type Spot } from "./site-layout.ts";

// The 3D library is large, so it is fetched only when a model is shown.
const Scene = lazy(() => import("./site-scene.tsx"));
class Safe extends Component<{ menu?: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div className="space-y-3">{this.props.menu}<Notice>The 3D model could not be loaded. The Locations page has the same information as a table.</Notice></div> : this.props.children; }
}
export const spotUrl = (s: Spot) => `/locations?${new URLSearchParams({ ...s })}`;

export function SiteModel(p: { map: SiteMap; focus?: string; spot?: Spot; /** A list to choose a building, shown in the picture. It stays usable when the picture cannot be shown. */ menu?: ReactNode; onPick: (s: Spot) => void }) {
  const { undrawn, unplaced, blocks, landmarks } = siteLayout(p.map), can = useCan(), [form, setForm] = useState<FormTarget | null>(null), here = places.filter((x) => x.building === p.focus), names = new Map([...blocks.map((b) => [shortName(b), b.name] as const), ...landmarks.map((l) => [l.short, l.name] as const).sort()]);
  return <div><EquipmentDialog target={form} onClose={() => setForm(null)} /><Safe menu={p.menu}><Suspense fallback={<div className="h-72 sm:h-96"><Loading /></div>}><Scene {...p} onEdit={can("records:edit") ? (id) => setForm({ mode: "edit", id }) : undefined} /></Suspense></Safe>
    {!p.focus && <dl aria-label="Short names" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted sm:hidden">{[...names].filter(([short, name]) => short !== name).map(([short, name]) => <div key={short} className="flex gap-1"><dt className="font-semibold text-text">{short}</dt><dd>{name}</dd></div>)}</dl>}
    {here.length > 0 && <details className="mt-2 text-sm"><summary className="flex min-h-11 cursor-pointer items-center font-medium">Numbers on the ground floor plan ({here.length})</summary><ul className="grid gap-x-4 gap-y-1 text-muted sm:grid-cols-2">{here.map((x) => <li key={x.n} className="flex gap-2"><span className="w-5 shrink-0 text-right font-semibold text-ok">{x.n}</span>{x.name}</li>)}</ul></details>}
    <p className="mt-2 text-xs text-muted">Schematic. The buildings and roads follow the site plan of 12/03/2025, in proportion. Heights are drawn 1.8 times larger than lengths, so the levels are easy to tell apart. The plan does not name the Guard house and the Distribution building; the site owner said where they are, and that the furnace stands in the middle of A1. Its size is an estimate. The places of items within a zone are estimates. Outlines on the ground are buildings without equipment in the documents. Rooms from the Zones & Rooms page stand along their wall. A panel has its long side against its wall once someone recorded it; its number counts from left to right for someone inside who faces that wall. In the corridor, front is the end nearest the entrance; its place and width are estimates.{!p.focus && unplaced.length > 0 && ` The place of these is not known, so they stand beyond the street: ${unplaced.join(", ")}.`} The height of a roof is not recorded: it is drawn just above the highest floor. Each box is one item, green when confirmed on site.{undrawn > 0 && ` ${undrawn} items without a level are not drawn.`}</p></div>;
}
