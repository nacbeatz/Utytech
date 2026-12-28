import { useState } from "react";
import { create } from "zustand";
import { compassPoint, CORRIDOR, inCorridor, POSITIONS, wallBearing, WALLS, type Placement, type Wall } from "@utilitytech/shared/types";
import { patch, post } from "@/services/api.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { Button, cn, ErrorNote, Field, Input, More } from "@/components/ui.tsx";
import type { MapItem } from "./site-layout.ts";

const NAMES: Record<Wall, string> = { front: "Front", back: "Back", left: "Left", right: "Right" };
const IN_CORRIDOR = { corridor_front: "Front (near end)", corridor_center: "Center", corridor_back: "Back (far end)", corridor_left: "Left side", corridor_right: "Right side" };
const short = (p: Placement) => p.replace("corridor_", "");
const FROM: Record<Wall, string> = { front: "the round-about side", back: "the far side", left: "the Batch house side", right: "the warehouse side" };
/** Each person chooses; it stays in their browser. */
const useReference = create<{ compass: boolean; set: (compass: boolean) => void }>((set) => ({
  compass: localStorage.getItem("ut-directions") === "compass", set: (compass) => { localStorage.setItem("ut-directions", compass ? "compass" : "walls"); set({ compass }); },
}));
/** How this person reads directions. Without a compass reading for the site only the wall names exist. */
export function useDirections() {
  const heading = useGet<{ heading: number | null }>("/site").data?.heading ?? null, wanted = useReference((s) => s.compass), compass = wanted && heading !== null;
  const name = (w: Wall) => compass ? `${compassPoint(wallBearing(w, heading!))} (${NAMES[w].toLowerCase()})` : NAMES[w];
  /** With what it is: "Front wall", "Corridor center". */
  return { heading, compass, name, full: (p: Placement) => inCorridor(p) ? `Corridor ${short(p)}` : `${name(p)} wall` };
}
/** The choices of a dropdown list: the four walls, then the parts of the corridor. */
export function PlaceOptions({ corridorOnly = false }: { corridorOnly?: boolean }) {
  const { name } = useDirections(), corridor = CORRIDOR.map((p) => <option key={p} value={p}>{IN_CORRIDOR[p]}</option>);
  return corridorOnly ? corridor : <><optgroup label="Wall">{WALLS.map((w) => <option key={w} value={w}>{name(w)}</option>)}</optgroup><optgroup label="Corridor, seen from the entrance">{corridor}</optgroup></>;
}
/** From where the numbers run from left to right. */
export const countedFrom = (p: Placement | "" | null) => `From left to right, ${!p || !inCorridor(p) ? "seen from inside" : p === "corridor_left" || p === "corridor_right" ? "facing this side of the corridor" : "seen from the entrance"}`;

const choice = (on: boolean) => cn("min-h-11 rounded-md border bg-card px-3 text-sm font-medium hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50", on && "border-accent bg-raised text-accent");
export function DirectionSwitch() {
  const { heading, compass } = useDirections(), set = useReference((s) => s.set);
  return <div><div role="group" aria-label="Directions" className="flex flex-wrap items-center gap-1"><span className="mr-1 text-sm text-muted">Directions</span>
    <button type="button" aria-pressed={!compass} onClick={() => set(false)} className={choice(!compass)}>Walls</button><button type="button" aria-pressed={compass} disabled={heading === null} onClick={() => set(true)} className={choice(compass)}>Compass</button></div>
    {heading === null && <p className="mt-1 text-xs text-muted">The compass works once an administrator has entered a reading on the Locations page.</p>}</div>;
}

/** Administrators only: one reading at the round-about gives the direction of every wall. */
export function CompassForm() {
  const can = useCan(), { heading } = useDirections(), [value, setValue] = useState<string | null>(null), [reason, setReason] = useState("");
  const shown = value ?? heading?.toString() ?? "", n = Number(shown), ok = shown !== "" && Number.isInteger(n) && n >= 0 && n < 360;
  const save = useAct((h: number | null) => patch("/site", { heading: h, reason }), () => { setValue(null); setReason(""); });
  if (!can("records:edit")) return null;
  return <More title={heading === null ? "Set the compass" : `Compass: ${heading}° at the round-about`}><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(n); }}>
    <p className="text-sm">Stand at the round-about and face the buildings. Hold your phone flat, pointing at them, and read the degrees in its compass app.</p>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Compass reading (degrees)" hint="0 is north, 90 east, 180 south, 270 west"><Input type="number" min={0} max={359} step={1} required value={shown} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Reason or evidence"><Input required value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    {ok && <p className="text-sm text-muted">{WALLS.map((w) => `${NAMES[w]} faces ${compassPoint(wallBearing(w, n)).toLowerCase()}`).join(", ")}.</p>}
    <ErrorNote error={save.error} /><div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" disabled={save.isPending || !ok || !reason.trim()}>Save compass</Button>{heading !== null && <Button disabled={save.isPending || !reason.trim()} onClick={() => save.mutate(null)}>Remove reading</Button>}</div></form></More>;
}

/** Puts the ticked panels on one wall, or in one part of the corridor. */
export function PlaceOnWall({ items, onDone }: { items: MapItem[]; onDone: () => void }) {
  const { name, full } = useDirections(), [reason, setReason] = useState(""), [from, setFrom] = useState("");
  const save = useAct((wall: Placement | null) => post("/locations/walls", { items: items.map((i) => ({ id: i._id, revision: i.revision })), wall, reason, ...(wall && from ? { from: Number(from) } : {}) }), () => { setFrom(""); onDone(); }), off = !items.length || !reason.trim() || save.isPending;
  return <div role="group" aria-label="Place on a wall or in the corridor" className="mb-4 space-y-3 rounded-md border bg-raised p-3">
    <p className="text-sm">Tick panels below, then press their wall or their part of the corridor. Picture yourself at the round-about, facing the buildings: {WALLS.map((w) => `${NAMES[w].toLowerCase()} is ${FROM[w]}`).join(", ")}. Walking into the corridor from there, its front is the near end and its back the far end.</p>
    <Field label="Reason or evidence" hint="For example: seen on site. It stays filled in for the next one."><Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></Field>
    <Field label="First position (optional)" hint={`To number them too: tick the panels from left to right as you face the wall or enter the corridor, and enter the number of the first, 1 to ${POSITIONS}.`}><Input type="number" min={1} max={POSITIONS} step={1} value={from} onChange={(e) => setFrom(e.target.value)} className="max-w-32" /></Field>
    <div role="group" aria-label="Walls" className="flex flex-wrap items-center gap-2"><span className="w-16 text-sm text-muted">Wall</span>{WALLS.map((w) => <Button key={w} disabled={off} onClick={() => save.mutate(w)}>{name(w)}</Button>)}</div>
    <div role="group" aria-label="Corridor" className="flex flex-wrap items-center gap-2"><span className="w-16 text-sm text-muted">Corridor</span>{CORRIDOR.map((p) => <Button key={p} disabled={off} aria-label={full(p)} onClick={() => save.mutate(p)}>{NAMES[short(p) as Wall] ?? "Center"}</Button>)}</div>
    <Button variant="ghost" disabled={off} onClick={() => save.mutate(null)}>Place not known</Button>
    <p role="status" className="text-sm text-muted">{items.length ? `${items.length} ticked` : save.isSuccess ? "Saved." : "Nothing ticked"}</p><ErrorNote error={save.error} /></div>;
}
