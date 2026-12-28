import { useState, type ReactNode } from "react";
import { ArrowRight, BadgeCheck, FileSpreadsheet, MapPin } from "lucide-react";
import { Link } from "react-router";
import type { Provenance } from "@utilitytech/shared/types";
import { patch, type Circuit, type EquipmentSummary, type SiteLocation, type SourceRef, type Test } from "@/services/api.ts";
import { useAct, useCan } from "@/hooks/index.ts";
import { cableText, date, flagText, rowRef, testValue } from "@/services/format.ts";
import { Badge, Button, cn, Dialog, ErrorNote, Field, Input } from "./ui.tsx";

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

export const levelText = (m: number) => `${m > 0 ? "+" : ""}${m.toFixed(1)}`;
export const locationUrl = (l: Pick<SiteLocation, "building" | "zone" | "levelM">) => `/locations?${new URLSearchParams({ building: l.building ?? "none", zone: l.zone && /^[A-Z]\d$/.test(l.zone) ? l.zone : "none", level: l.levelM === null ? "none" : String(l.levelM) })}`;
export function LocationLine({ location, verified }: { location: SiteLocation | null; verified: boolean }) {
  if (!location) return <span className="inline-flex items-center gap-1 text-sm text-warn-text"><MapPin aria-hidden className="size-4" />Location unknown</span>;
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted"><MapPin aria-hidden className="size-4" /><span>{location.code ? <span className="id text-text">{location.code}</span> : location.description}{location.code && location.place && <span>, {location.place}</span>}</span>{!verified && <span className="text-xs text-warn-text">not verified</span>}</span>;
}

export function TestSummary({ test }: { test: Test | null }) {
  if (!test) return <span className="text-muted">No test recorded</span>;
  const v = testValue(test);
  return <span>{test.recordedResult === "NOT_APPLICABLE" ? "Not applicable" : test.recordedResult ?? "Result unclear"}{v ? ` · ${v}` : ""} <span className="text-muted">recorded {date(test.testDate) ?? "without a valid date"}</span></span>;
}

export function CircuitRoute({ c }: { c: Circuit }) {
  const panel = c.source ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.source.equipmentId, "electrical")}>{c.source.equipmentId}</Link> : <span>Unknown</span>;
  const other = c.destination ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.destination.equipmentId, "electrical")}>{c.destination.equipmentId}</Link> : <span className={cn(!c.destinationText && "text-muted")}>{c.destinationText ?? "No destination recorded"}</span>;
  const inward = c.assumedSupply || c.incomerRow;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {inward ? other : panel}
      <ArrowRight aria-hidden className="size-4 shrink-0 text-muted" />
      {inward ? panel : other}
      {c.assumedSupply && c.verificationStatus !== "verified" && <Badge tone="warn">Supply not verified</Badge>}
      {c.documentedSupply && c.verificationStatus !== "verified" && <Badge tone="warn">{c.supplyBasis === "site_owner" ? "From site owner, not verified" : "Documented, not verified"}</Badge>}
      {c.standby && <Badge>Standby supply</Badge>}
    </span>
  );
}

export function CircuitRow({ c, onOpen, showRoute }: { c: Circuit; onOpen: (id: string) => void; showRoute?: boolean }) {
  const cable = cableText(c.cable) ?? (c.cable?.rawSize && `cable noted as “${c.cable.rawSize}”`), rating = c.protection?.provenance.ratedCurrentA?.raw;
  return (
    <li className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[9rem_1fr_auto] sm:items-start">
      <button className="id min-h-9 text-left text-accent hover:underline" onClick={() => onOpen(c._id)}>{c.feederReference ?? "No reference"}</button>
      <div className="min-w-0 text-sm">
        {showRoute ? <CircuitRoute c={c} /> : c.destination ? <Link className="id text-accent hover:underline" to={equipmentUrl(c.destination.equipmentId, "electrical")}>{c.destination.equipmentId}</Link> : <span className={cn("break-words", !c.destinationText && "text-muted")}>{c.destinationText ?? "No destination recorded"}</span>}{!showRoute && c.standby && <> <Badge>Standby supply</Badge></>}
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
