import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Loading, Notice } from "@/components/ui.tsx";
import { useCan } from "@/hooks/index.ts";
import { EquipmentDialog, type FormTarget } from "./equipment-form.tsx";
import { siteLayout, type SiteMap, type Spot } from "./site-layout.ts";

// The 3D library is large, so it is fetched only when a model is shown.
const Scene = lazy(() => import("./site-scene.tsx"));
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Notice>The 3D model could not be loaded. The Locations page has the same information as a table.</Notice> : this.props.children; }
}
export const spotUrl = (s: Spot) => `/locations?${new URLSearchParams({ ...s })}`;

export function SiteModel(p: { map: SiteMap; focus?: string; spot?: Spot; onPick: (s: Spot) => void }) {
  const { undrawn, unplaced } = siteLayout(p.map), can = useCan(), [form, setForm] = useState<FormTarget | null>(null);
  return <div><EquipmentDialog target={form} onClose={() => setForm(null)} /><Safe><Suspense fallback={<div className="h-72 sm:h-96"><Loading /></div>}><Scene {...p} onEdit={can("records:edit") ? (id) => setForm({ mode: "edit", id }) : undefined} /></Suspense></Safe>
    <p className="mt-2 text-xs text-muted">Schematic. Only the level heights are to scale. The places of the buildings come from the site owner; sizes, distances and places within a zone are estimates. Rooms from the Zones & Rooms page stand along their wall. A panel has its long side against its wall once someone recorded it; its number counts from left to right for someone inside who faces that wall. In the corridor, front is the end nearest the entrance; its place and width are estimates.{!p.focus && unplaced.length > 0 && ` The place of these is not known, so they stand beyond the road: ${unplaced.join(", ")}.`} Each box is one item, green when confirmed on site.{undrawn > 0 && ` ${undrawn} items without a level are not drawn.`}</p></div>;
}
