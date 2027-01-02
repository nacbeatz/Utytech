import { useEffect, useId, useState, type ReactNode } from "react";
import { ArrowRight, BadgeCheck, ChevronDown, FileSpreadsheet, MapPin, Pencil, Plus } from "lucide-react";
import { Link } from "react-router";
import { DEVICE_TYPES, FED_TYPES, PASSES_ON, type Provenance } from "@utilitytech/shared/types";
import { api, patch, post, type Circuit, type EquipmentSummary, type SiteLocation, type SourceRef, type Test } from "@/services/api.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { key, levelOf, ROOF } from "@/features/site-layout.ts";
import { cableText, date, flagText, rowRef, testValue } from "@/services/format.ts";
import { Badge, Button, cn, Dialog, ErrorNote, Field, Input, Select } from "./ui.tsx";

export const equipmentUrl = (id: string, tab?: string) => `/equipment/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ""}`;

/** Sits beside "Not yet verified". Changes no values: it only records who confirmed the record, and on what evidence. */
export function VerifyButton({ what, title, path, body, children }: { what: string; title: string; path: string; body: { revision: number; [k: string]: unknown }; children: ReactNode }) {
  const can = useCan(), [open, setOpen] = useState(false), [reason, setReason] = useState("");
  const close = () => { setOpen(false); setReason(""); save.reset(); };
  const save = useAct(() => patch(path, { ...body, reason: reason.trim(), verify: true }), () => close());
  if (!can("records:edit")) return null;
  return (
    <>
      <Button size="sm" aria-label={`Verify ${what}`} onClick={() => setOpen(true)}><BadgeCheck aria-hidden />Verify</Button>
      <Dialog open={open} onClose={close} title={title}>
        <div className="space-y-2 text-sm text-muted">{children}</div>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          <Field label="Reason or evidence"><Input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. checked on site, drawing number" /></Field>
          <ErrorNote error={save.error} />
          <div className="flex flex-wrap justify-end gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary" disabled={save.isPending || !reason.trim()}>Mark verified</Button></div>
        </form>
      </Dialog>
    </>
  );
}

/** Field for what a circuit feeds. It suggests equipment and loads that are on record, so the same thing gets the same name. Any other text is fine. */
export function LoadInput({ value, onChange, ...p }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; required?: boolean }) {
  const id = useId(), [q, setQ] = useState("");
  useEffect(() => { const wait = setTimeout(() => setQ(value.trim()), 250); return () => clearTimeout(wait); }, [value]);
  const { data } = useGet<{ equipment: EquipmentSummary[]; circuits: Circuit[] }>(q.length > 1 ? `/search?limit=20&q=${encodeURIComponent(q)}` : null), named = (data?.circuits ?? []).flatMap((c) => !c.destination && c.destinationText?.toLowerCase().includes(q.toLowerCase()) ? [c.destinationText] : []);
  return <><Input {...p} maxLength={200} list={id} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. Conveyor C1932, Lighting" /><datalist id={id}>{[...new Set([...(data?.equipment ?? []).map((e) => e.equipmentId), ...named])].map((t) => <option key={t} value={t} />)}</datalist></>;
}
export const LOAD_HINT = "The exact identifier of registered equipment links to it";
/** End loads and panels are drawn differently, so a person can say which it is. */
export const FedSelect = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <Select value={value} onChange={(e) => onChange(e.target.value)}><option value="">Not chosen</option>{PASSES_ON.map((k) => <option key={k} value={k}>{FED_TYPES[k]}</option>)}<optgroup label="End load">{Object.entries(FED_TYPES).filter(([k]) => !PASSES_ON.some((x) => x === k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</optgroup></Select>;
const PanelNote = ({ show }: { show: boolean }) => show ? <p className="text-sm text-muted">Give the panel its exact identifier. If it is not registered yet, it is added to Equipment, without a location.</p> : null;
/** The panel's own supply and bus couplings are rows in the same list, but they are not loads. */
export const loadIsOpen = (c: Circuit) => !c.assumedSupply && !c.documentedSupply && !c.incomerRow && c.kind !== "incomer" && c.kind !== "coupling";
/** The words of the workbook, where a person corrected them. */
/** Where the load stands, in words. A machine with its own record says so there. */
export const loadPlace = (c: Circuit) => c.destination ? c.destination.category === "Machine" ? c.destination.description ?? null : null : c.destinationPlace ?? null;
export const wordsBefore = (c: Circuit) => { const p = c.provenance.destinationText, raw = p?.cell && p.status === "verified" ? String(p.raw ?? "").replace(/\s+/g, " ").trim() : ""; return raw && raw !== c.destinationText ? raw : null; };
/** Panels often have many such rows, seen in one round: the last reason is filled in for the next one. */
let lastReason = "";
/** Sits beside the load, or beside "No destination recorded". Registered equipment is changed in the circuit itself. */
export function EditLoad({ c }: { c: Circuit }) {
  const can = useCan(), [open, setOpen] = useState(false), [text, setText] = useState(""), [type, setType] = useState(""), [reason, setReason] = useState(""), line = c.feederReference ?? "without a feeder number", now = c.destinationText ?? "", first = wordsBefore(c);
  const close = () => { setOpen(false); save.reset(); }, save = useAct(() => patch(`/circuits/${c._id}`, { revision: c.revision, ...(text.trim() !== now ? { destinationText: text.trim() || null } : {}), ...(type !== (c.fedType ?? "") ? { fedType: type || null } : {}), reason: reason.trim() }), () => { lastReason = reason.trim(); close(); });
  if (c.destination || !loadIsOpen(c) || !can("records:edit")) return null;
  /* Only a text that a person added can go away again. */
  const removable = !!now && !c.provenance.destinationText?.cell, ready = !!reason.trim() && (text.trim() !== now || type !== (c.fedType ?? "")) && (!!text.trim() || removable);
  const start = () => { setText(now); setType(c.fedType ?? ""); setReason(lastReason); setOpen(true); };
  return <>
    {now ? <button type="button" aria-label={`Edit load or panel of ${line}`} title="Edit load or panel" onClick={start} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-text"><Pencil aria-hidden className="size-4" /></button>
      : <Button size="sm" aria-label={`Add load or panel to ${line}`} onClick={start}><Plus aria-hidden />Add load or panel</Button>}
    <Dialog open={open} onClose={close} title={`What does ${c.source?.equipmentId ?? "this panel"} ${line} feed?`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(undefined); }}>
        <Field label="What is it?"><FedSelect value={type} onChange={setType} /></Field>
        <PanelNote show={type === "panel"} />
        <Field label="Load or panel" hint={LOAD_HINT}><LoadInput autoFocus required={!removable} value={text} onChange={setText} /></Field>
        {(first ?? (now && !removable)) && <p className="text-sm text-muted">The workbook says “{first ?? now}”. That stays on record.</p>}
        {removable && <p className="text-sm text-muted">Leave the name empty to remove it.</p>}
        <Field label="Reason or evidence"><Input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. label in the panel, seen on site" /></Field>
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary" disabled={save.isPending || !ready}>Save</Button></div>
      </form>
    </Dialog>
  </>;
}

/** For a circuit that is not in the workbook, such as one read from a drawing. */
export const VOLTAGE_HINT = "e.g. 400 V or 24 V DC. Empty if not known";
export function AddCircuit({ panel }: { panel: string }) {
  const can = useCan(), empty = { type: "", feeder: "", load: "", voltage: "", cableType: "", cableSize: "", deviceType: "", rating: "" }, [open, setOpen] = useState(false), [f, setF] = useState(empty), [reason, setReason] = useState("");
  const bind = (k: keyof typeof empty) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) }), ready = !!f.type && !!f.load.trim() && !!reason.trim();
  const close = () => { setOpen(false); save.reset(); }, save = useAct(() => post(`/equipment/${encodeURIComponent(panel)}/circuits`, { feederReference: f.feeder.trim() || null, destinationText: f.load.trim(), fedType: f.type || null, voltage: f.voltage, cableType: f.cableType, cableSize: f.cableSize, deviceType: f.deviceType || null, rating: f.rating, reason: reason.trim() }), () => { lastReason = reason.trim(); close(); });
  if (!can("records:edit")) return null;
  return <>
    <Button size="sm" onClick={() => { setF(empty); setReason(lastReason); setOpen(true); }}><Plus aria-hidden />Add circuit</Button>
    <Dialog open={open} onClose={close} title={`Add a circuit to ${panel}`} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(undefined); }}>
        <div className="space-y-2 sm:col-span-2"><Field label="What does it feed?"><FedSelect value={f.type} onChange={(type) => setF({ ...f, type })} /></Field><PanelNote show={f.type === "panel"} /></div>
        <Field label="Feeder number" hint="As printed on the panel or drawing. Empty if there is none"><Input maxLength={60} className="font-mono" {...bind("feeder")} /></Field>
        <Field label="Load or panel" hint={LOAD_HINT}><LoadInput required value={f.load} onChange={(load) => setF({ ...f, load })} /></Field>
        <Field label="Cable type"><Input maxLength={120} {...bind("cableType")} /></Field>
        <Field label="Cable size" hint="As written, e.g. 4G2,5"><Input maxLength={60} {...bind("cableSize")} /></Field>
        <Field label="Protective device type"><Select {...bind("deviceType")}><option value="">Not known</option>{DEVICE_TYPES.map((d) => <option key={d} value={d}>{d.replaceAll("_", " ")}</option>)}</Select></Field>
        <Field label="Rating or setting (A)" hint="As written, e.g. 16 or 2,2-3,2"><Input maxLength={30} {...bind("rating")} /></Field>
        <Field label="Voltage" hint={VOLTAGE_HINT}><Input maxLength={20} {...bind("voltage")} /></Field>
        <div className="space-y-3 sm:col-span-2"><Field label="Reason or evidence"><Input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. drawing number and page" /></Field>
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary" disabled={save.isPending || !ready}>Save circuit</Button></div></div>
      </form>
    </Dialog>
  </>;
}
/** Only for a circuit that a person added. */
export function RemoveCircuit({ c, onDone }: { c: Circuit; onDone: () => void }) {
  const can = useCan(), [open, setOpen] = useState(false), [reason, setReason] = useState("");
  const close = () => { setOpen(false); save.reset(); }, save = useAct(async () => { await api(`/circuits/${c._id}`, { method: "DELETE", body: { revision: c.revision, reason: reason.trim() } }); onDone(); });
  if (c.sourceRecord || !can("records:edit")) return null;
  return <>
    <Button size="sm" onClick={() => setOpen(true)}>Remove circuit</Button>
    <Dialog open={open} onClose={close} title={`Remove circuit ${c.feederReference ?? "without a feeder number"}?`}>
      <p className="text-sm text-muted">Someone added this circuit in the app. Removing it cannot be undone here.</p>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) save.mutate(undefined); }}>
        <Field label="Reason or evidence"><Input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. entered twice" /></Field>
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary" disabled={save.isPending || !reason.trim()}>Remove</Button></div>
      </form>
    </Dialog>
  </>;
}

/** The cell a value was read from. Present beside every imported fact. */
export const SourceTag = ({ source, cell }: { source?: SourceRef | null; cell?: string | null }) => source ? (
  <span title={`${source.workbook} · ${source.worksheet} · row ${source.row}`} className="inline-flex max-w-full items-center gap-1 rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted"><FileSpreadsheet aria-hidden className="size-3 shrink-0" /><span className="truncate">{cell && !cell.includes(":") ? cell : rowRef(source)}</span></span>
) : null;

export function Fact({ label, value, prov, raw, missing = "Not recorded" }: { label: string; value: ReactNode; prov?: Provenance; raw?: boolean; missing?: string }) {
  const empty = value === null || value === undefined || value === "";
  const showRaw = prov?.raw !== null && prov?.raw !== undefined && (raw || empty);
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn("break-words", empty && "text-muted")}>
        {empty ? (showRaw ? "Not interpreted" : missing) : value}
        {prov?.cell && !prov.cell.includes(":") && <span className="ml-2 align-middle font-mono text-[11px] text-muted">{prov.cell}</span>}
        {showRaw && <span className="mt-0.5 block font-mono text-xs text-warn-text">Source: {String(prov!.raw)}</span>}
        {prov?.status === "needs_review" && prov.note && <span className="mt-0.5 block text-xs text-warn-text">{prov.note}</span>}
      </dd>
    </div>
  );
}
export const Facts = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-1 gap-x-6 gap-y-3 min-[400px]:grid-cols-2">{children}</dl>;
export const Flags = ({ flags }: { flags: string[] }) => flags.length ? <ul className="flex flex-wrap gap-1.5">{flags.map((f) => <li key={f}><Badge tone="warn">{flagText(f)}</Badge></li>)}</ul> : null;

export const levelText = (m: number) => m === ROOF ? "Roof" : `${m > 0 ? "+" : ""}${m.toFixed(1)}`;
export const levelName = (m: number) => m === ROOF ? "Roof" : `${levelText(m)} m`;
export const locationUrl = (l: Pick<SiteLocation, "building" | "zone" | "levelM"> & { roof?: boolean }) => `/locations?${new URLSearchParams({ building: l.building ?? "none", zone: l.zone && /^[A-Z]\d(-[12])?$/.test(l.zone) ? l.zone : "none", level: key(levelOf(l)) })}`;
export function LocationLine({ location, verified }: { location: SiteLocation | null; verified: boolean }) {
  if (!location) return <span className="inline-flex items-center gap-1 text-sm text-warn-text"><MapPin aria-hidden className="size-4" />Location unknown</span>;
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted"><MapPin aria-hidden className="size-4" /><span>{location.code ? <span className="id text-text">{location.code}</span> : location.description}{location.code && location.place && <span>, {location.place}</span>}</span>{!verified && <span className="text-xs text-warn-text">not verified</span>}</span>;
}

export function TestSummary({ test }: { test: Test | null }) {
  if (!test) return <span className="text-muted">No test recorded</span>;
  const v = testValue(test);
  return <span>{test.recordedResult === "NOT_APPLICABLE" ? "Not applicable" : test.recordedResult ?? "Result unclear"}{v ? ` · ${v}` : ""} <span className="text-muted">recorded {date(test.testDate) ?? "without a valid date"}</span></span>;
}

const ends = (c: Circuit) => {
  const panel = c.source ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.source.equipmentId, "electrical")}>{c.source.equipmentId}</Link> : <span>Unknown</span>;
  const other = c.destination ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.destination.equipmentId, "electrical")}>{c.destination.equipmentId}</Link> : <><span className={cn(!c.destinationText && "text-muted")}>{c.destinationText ?? "No destination recorded"}</span>{c.fedType && <Badge>{FED_TYPES[c.fedType]}</Badge>}<EditLoad c={c} /></>;
  return c.assumedSupply || c.incomerRow ? { from: other, to: panel } : { from: panel, to: other };
};
const SupplyBadges = ({ c }: { c: Circuit }) => <>
  {c.assumedSupply && c.verificationStatus !== "verified" && <Badge tone="warn">Supply not verified</Badge>}
  {c.documentedSupply && c.verificationStatus !== "verified" && <Badge tone="warn">{c.supplyBasis === "site_owner" ? "From site owner, not verified" : "Documented, not verified"}</Badge>}
  {c.standby && <Badge>Standby supply</Badge>}
</>;
export function CircuitRoute({ c }: { c: Circuit }) {
  const { from, to } = ends(c);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {from}
      <ArrowRight aria-hidden className="size-4 shrink-0 text-muted" />
      {to}
      <SupplyBadges c={c} />
    </span>
  );
}

const noted = (raw: unknown) => raw === null || raw === undefined || raw === "" ? null : `noted as “${String(raw)}”`;
/** One line in a panel's list: the feeder and the equipment at the other end. The rest opens below it. Warnings stay in sight. */
export function CircuitLine({ c, end, onOpen }: { c: Circuit; end: "from" | "to"; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false), id = useId(), t = c.latestTest, line = c.feederReference ?? "No reference";
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-2">
        <div className="grid min-w-0 flex-1 gap-x-4 sm:grid-cols-[9rem_1fr] sm:items-center">
          <button className="id min-h-9 text-left text-accent hover:underline" onClick={() => onOpen(c._id)}>{line}</button>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm [overflow-wrap:anywhere]">{ends(c)[end]}{end === "to" && loadPlace(c) && <span className="text-xs text-muted">{loadPlace(c)}</span>}{end === "from" ? <SupplyBadges c={c} /> : c.standby && <Badge>Standby supply</Badge>}{t?.recordedResult === "NOK" && <Badge tone="warn">Last test NOK</Badge>}</span>
        </div>
        <button type="button" aria-expanded={open} aria-controls={id} aria-label={`Details of ${line}`} onClick={() => setOpen(!open)} className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-sm text-muted hover:bg-raised hover:text-text"><span aria-hidden className="hidden sm:inline">Details</span><ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} /></button>
      </div>
      <div id={id} hidden={!open} className="mb-2 mt-1 rounded-md bg-raised/50 p-3 text-sm">{open && <Facts>
        <Fact label="Cable" value={cableText(c.cable) ?? noted(c.cable?.rawSize)} />
        <Fact label="Rated current" value={c.protection?.ratedCurrentA ? `${c.protection.ratedCurrentA} A` : noted(c.protection?.provenance.ratedCurrentA?.raw)} />
        <Fact label="Voltage" value={c.voltage} />
        <Fact label="Insulation test" value={t ? t.recordedResult === "NOT_APPLICABLE" ? "Not applicable" : t.recordedResult ?? "Result unclear" : null} missing="No test recorded" />
        <Fact label="Measurement" value={t && (testValue(t) ?? noted(t.rawValue))} />
        <Fact label="Test date" value={t && date(t.testDate)} missing={t ? "Without a valid date" : "Not recorded"} />
        <Fact label="Row in the source file" value={c.sourceRecord && <SourceTag source={c.sourceRecord} />} />
      </Facts>}</div>
    </li>
  );
}

export function CircuitRow({ c, onOpen, showRoute }: { c: Circuit; onOpen: (id: string) => void; showRoute?: boolean }) {
  const cable = cableText(c.cable) ?? (c.cable?.rawSize && `cable noted as “${c.cable.rawSize}”`), rating = c.protection?.provenance.ratedCurrentA?.raw;
  return (
    <li className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[9rem_1fr_auto] sm:items-start">
      <button className="id min-h-9 text-left text-accent hover:underline" onClick={() => onOpen(c._id)}>{c.feederReference ?? "No reference"}</button>
      <div className="min-w-0 text-sm">
        {showRoute ? <CircuitRoute c={c} /> : c.destination ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.destination.equipmentId, "electrical")}>{c.destination.equipmentId}</Link> : <span className={cn("break-words", !c.destinationText && "text-muted")}>{c.destinationText ?? "No destination recorded"}</span>}{loadPlace(c) && <span className="block break-words text-xs text-muted">{loadPlace(c)}</span>}{!showRoute && c.standby && <> <Badge>Standby supply</Badge></>}
        <p className="text-muted">{[cable, c.protection?.ratedCurrentA ? `${c.protection.ratedCurrentA} A` : rating && `rating noted as “${rating}”`].filter(Boolean).join(" · ") || "No cable or protection recorded"}</p>
        {c.latestTest && <p className="text-muted"><TestSummary test={c.latestTest} /></p>}
      </div>
      <SourceTag source={c.sourceRecord} />
    </li>
  );
}
export const EquipmentRow = ({ e }: { e: EquipmentSummary }) => (
  <li className="py-3"><Link to={equipmentUrl(e.equipmentId)} className="group block"><span className="flex flex-wrap items-center gap-2"><span className="id text-accent group-hover:underline">{e.equipmentId}</span><Badge>{e.category}</Badge>{e.exact && <Badge tone="accent">Exact match</Badge>}</span>{e.description && <span className="mt-0.5 block text-sm">{e.description}</span>}<LocationLine location={e.location} verified={e.locationVerified} /></Link></li>
);
