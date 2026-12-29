import { useState } from "react";
import { EQUIPMENT_CATEGORIES, PLACEMENTS, POSITIONS, type Placement } from "@utilitytech/shared/types";
import { patch, post, type EquipmentFull } from "@/services/api.ts";
import { useAct, useGet } from "@/hooks/index.ts";
import { Button, Dialog, ErrorNote, Field, Input, Loading, Select, Textarea } from "@/components/ui.tsx";
import { countedFrom, PlaceOptions } from "./directions.tsx";
import { placeName, sameSquare } from "./rooms.tsx";
import type { MapRoom, SiteMap } from "./site-layout.ts";

/** new: empty, or with the place it was opened from. copy: everything but the history. edit: an existing record, its name included. */
export type FormTarget = { mode: "new"; code?: string } | { mode: "copy" | "edit"; id: string };

export function EquipmentDialog({ target, onClose, onSaved }: { target: FormTarget | null; onClose: () => void; onSaved?: (e: EquipmentFull) => void }) {
  const id = target && target.mode !== "new" ? target.id : null, { data, error } = useGet<EquipmentFull>(id && `/equipment/${encodeURIComponent(id)}`);
  return <Dialog wide open={!!target} onClose={onClose} title={!target || target.mode === "new" ? "New equipment" : target.mode === "copy" ? `Duplicate ${data?.equipmentId ?? ""}` : `Edit ${data?.equipmentId ?? ""}`}>
    <ErrorNote error={error} />{target && (target.mode === "new" ? <Form mode="new" code={target.code} onClose={onClose} onSaved={onSaved} /> : data ? <Form key={`${data._id}${data.revision}`} mode={target.mode} e={data} onClose={onClose} onSaved={onSaved} /> : !error && <Loading />)}
  </Dialog>;
}

function Form({ mode, e, code, onClose, onSaved }: { mode: FormTarget["mode"]; e?: EquipmentFull; code?: string; onClose: () => void; onSaved?: (e: EquipmentFull) => void }) {
  const edit = mode === "edit", { data: map } = useGet<SiteMap>("/locations/map");
  const [f, setF] = useState({ equipmentId: e?.equipmentId ?? "", name: e?.name ?? "", category: e?.category ?? "DP", voltage: e?.voltage ?? "", kw: e?.ratedPowerKw?.toString() ?? "", description: e?.description ?? "", aliases: edit ? e!.aliases.join(", ") : "", code: e?.location?.code ?? code ?? "", place: e?.location?.description ?? "", wall: e?.wall ?? "", roomId: e?.roomId ?? "", position: (edit && e?.position?.toString()) || "", reason: "" });
  const set = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF({ ...f, [k]: ev.target.value });
  const id = f.equipmentId.trim(), renamed = edit && id !== e!.equipmentId, same = mode === "copy" && id.toLowerCase() === e!.equipmentId.toLowerCase(), off = !id || same || (edit && !f.reason.trim());
  // Where it stands now, and the room it would go to.
  const rooms = map?.rooms ?? [], room = rooms.find((r) => r._id === f.roomId), now = map?.items.find((i) => i._id === e?._id), away = edit && room && !(now && sameSquare(now, room)), hasPlace = !!room || (edit ? !!now || !!e?.location : !!(f.code.trim() || f.place.trim()));
  const taken = new Map((map?.items ?? []).filter((i) => (!edit || i._id !== e!._id) && i.wall === f.wall && i.position && (room ? i.roomId === room._id : !i.roomId && now && sameSquare(i, now))).map((i) => [i.position!, i.equipmentId]));
  const groups = new Map<string, MapRoom[]>(); for (const r of [...rooms].sort((a, b) => Number(!!now && sameSquare(now, b)) - Number(!!now && sameSquare(now, a)))) groups.set(placeName(r), [...(groups.get(placeName(r)) ?? []), r]);
  const place = { roomId: f.roomId || null, wall: (f.wall || null) as Placement | null, position: f.position ? Number(f.position) : null };
  const save = useAct((verify: boolean): Promise<EquipmentFull> => {
    const own = { name: f.name, description: f.description, category: f.category, voltage: f.voltage, ratedPowerKw: f.kw ? Number(f.kw) : null, aliases: f.aliases.split(",").map((a) => a.trim()).filter(Boolean) };
    return edit ? patch(`/equipment/${e!._id}`, { revision: e!.revision, reason: f.reason, ...own, ...place, ...(renamed ? { equipmentId: id } : {}), ...(verify ? { verify: true } : {}) })
      : post("/equipment", { equipmentId: id, ...own, location: f.code.trim() || f.place.trim() ? { code: f.code, description: f.place } : null, ...place });
  }, (r) => { onClose(); onSaved?.(r); });
  return <form className="grid gap-3 sm:grid-cols-2" onSubmit={(ev) => { ev.preventDefault(); if (!off) save.mutate(false); }}>
    {mode === "copy" && <p className="text-sm text-muted sm:col-span-2">This copies the details and the place. Circuits, documents, tests and “verified” marks stay with {e!.equipmentId}.</p>}
    <div className="sm:col-span-2"><Field label="Identifier" hint={same ? "Give the copy its own identifier." : renamed ? `“${e!.equipmentId}” stays as an alias, so search and later imports still find this record.` : "As printed on the panel"}><Input autoFocus required maxLength={120} className="font-mono" value={f.equipmentId} onChange={set("equipmentId")} /></Field></div>
    <Field label="Name"><Input value={f.name} maxLength={200} onChange={set("name")} /></Field><Field label="Category"><Select value={f.category} onChange={set("category")}>{EQUIPMENT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
    <Field label="Voltage"><Input placeholder={e?.stated.voltage ?? undefined} value={f.voltage} maxLength={60} onChange={set("voltage")} /></Field><Field label="Rated power (kW)"><Input type="number" min="0" step="any" value={f.kw} onChange={set("kw")} /></Field>
    <div className="sm:col-span-2"><Field label="Description or function"><Textarea value={f.description} maxLength={1000} onChange={set("description")} /></Field></div>
    {!edit && <><Field label="Location code" hint="For example F10-A2-5.5-UPS"><Input className="font-mono" value={f.code} maxLength={60} onChange={set("code")} /></Field><Field label="Place in words"><Input value={f.place} maxLength={300} onChange={set("place")} /></Field></>}
    <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
      <Field label="Room" hint={away ? `Moves it to ${placeName(room!)}.` : rooms.length ? "From the Zones & Rooms page" : "An administrator adds rooms on the Zones & Rooms page."}><Select value={f.roomId} onChange={(ev) => setF({ ...f, roomId: ev.target.value, wall: PLACEMENTS.find((w) => w === rooms.find((r) => r._id === ev.target.value)?.wall) ?? "", position: "" })}><option value="">No room chosen</option>{[...groups].map(([at, list]) => <optgroup key={at} label={at}>{list.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</optgroup>)}</Select></Field>
      <Field label="Wall or corridor" hint={hasPlace ? "Its long side stands along it" : "Choose a room or location first"}><Select disabled={!hasPlace} value={f.wall} onChange={(ev) => setF({ ...f, wall: ev.target.value, position: "" })}><option value="">Not known</option><PlaceOptions /></Select></Field>
      <Field label="Position" hint={countedFrom(f.wall as Placement | "")}><Select disabled={!f.wall || !hasPlace} value={f.position} onChange={set("position")}><option value="">Not known</option>{Array.from({ length: POSITIONS }, (_, i) => i + 1).map((n) => <option key={n} value={n} disabled={taken.has(n)}>{n}{taken.has(n) ? ` (${taken.get(n)})` : ""}</option>)}</Select></Field>
    </div>
    <Field label="Aliases" hint="Other names, separated by commas"><Input value={f.aliases} onChange={set("aliases")} /></Field>{edit && <Field label="Reason or evidence"><Input required maxLength={500} value={f.reason} onChange={set("reason")} /></Field>}
    <div className="space-y-3 sm:col-span-2"><ErrorNote error={save.error} /><div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>Cancel</Button>{edit && <Button disabled={save.isPending || off} onClick={() => save.mutate(true)}>Save and mark verified</Button>}<Button type="submit" variant="primary" disabled={save.isPending || off}>{edit ? "Save changes" : "Add equipment"}</Button></div></div>
  </form>;
}
