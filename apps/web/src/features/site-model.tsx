import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Loading, Notice } from "@/components/ui.tsx";
import { useCan } from "@/hooks/index.ts";
import { EquipmentDialog, type FormTarget } from "./equipment-form.tsx";
import { shortName, siteLayout, type SiteMap, type Spot } from "./site-layout.ts";

// The 3D library is large, so it is fetched only when a model is shown.
const Scene = lazy(() => import("./site-scene.tsx"));
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Notice>The 3D model could not be loaded. The Locations page has the same information as a table.</Notice> : this.props.children; }
}
export const spotUrl = (s: Spot) => `/locations?${new URLSearchParams({ ...s })}`;

export function SiteModel(p: { map: SiteMap; focus?: string; spot?: Spot; onPick: (s: Spot) => void }) {
  const { undrawn, unplaced, blocks, landmarks } = siteLayout(p.map), can = useCan(), [form, setForm] = useState<FormTarget | null>(null), names = new Map([...blocks.map((b) => [shortName(b), b.name] as const), ...landmarks.map((l) => [l.short, l.name] as const).sort()]);
  return <div><EquipmentDialog target={form} onClose={() => setForm(null)} /><Safe><Suspense fallback={<div className="h-72 sm:h-96"><Loading /></div>}><Scene {...p} onEdit={can("records:edit") ? (id) => setForm({ mode: "edit", id }) : undefined} /></Suspense></Safe>
    {!p.focus && <dl aria-label="Short names" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted sm:hidden">{[...names].filter(([short, name]) => short !== name).map(([short, name]) => <div key={short} className="flex gap-1"><dt className="font-semibold text-text">{short}</dt><dd>{name}</dd></div>)}</dl>}
    <p className="mt-2 text-xs text-muted">Schematic. Only the level heights are to scale. The shapes and places of the buildings follow the site plan; it shows no scale, so sizes in metres are estimates, like the places within a zone. The names of the Distribution building and Guard house cannot be read on the plan, so their places are less certain. Outlines on the ground are buildings without equipment in the documents. Rooms from the Zones & Rooms page stand along their wall. A panel has its long side against its wall once someone recorded it; its number counts from left to right for someone inside who faces that wall. In the corridor, front is the end nearest the entrance; its place and width are estimates.{!p.focus && unplaced.length > 0 && ` The place of these is not known, so they stand beyond the street: ${unplaced.join(", ")}.`} Each box is one item, green when confirmed on site.{undrawn > 0 && ` ${undrawn} items without a level are not drawn.`}</p></div>;
}
