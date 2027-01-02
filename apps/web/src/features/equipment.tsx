import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Copy, Plus } from "lucide-react";
import { Tabs } from "radix-ui";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { faultReportSchema, maintenanceSchema } from "@utilitytech/shared/schemas";
import { EQUIPMENT_CATEGORIES, MAINTENANCE_TYPES, SYMPTOMS, type Symptom } from "@utilitytech/shared/types";
import { api, patch, post, type Circuit, type CircuitFull, type Doc, type EquipmentFull, type EquipmentSummary, type Page } from "@/services/api.ts";
import { cableText, date, dateTime, num, rowRef } from "@/services/format.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { Badge, Button, Card, CardTitle, EditButton, Empty, ErrorNote, Field, Input, Loading, More, Notice, openSection, PageTitle, Pager, Select, StatusBadge, Textarea } from "@/components/ui.tsx";
import { CircuitLine, CircuitRow, equipmentUrl, EquipmentRow, Fact, Facts, Flags, locationUrl, SourceTag, TestSummary, VerifyButton } from "@/components/records.tsx";
import { PlaceOptions, useDirections } from "./directions.tsx";
import { EquipmentDialog, type FormTarget } from "./equipment-form.tsx";
import { CircuitDrawer } from "./circuit-drawer.tsx";
import { Network, OutgoingCircuits } from "./network.tsx";
import { DocumentList, UploadDocument } from "./documents.tsx";

export function DirectoryPage() {
  const can = useCan(), go = useNavigate(), [form, setForm] = useState<FormTarget | null>(null), [params, setParams] = useSearchParams(), page = Number(params.get("page") ?? 1), [q, setQ] = useState(params.get("q") ?? "");
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  const query = new URLSearchParams([...params].filter(([k]) => ["q", "category", "building", "location", "page"].includes(k)));
  const { data, error } = useGet<Page<EquipmentSummary>>(`/equipment?${query}`);
  return (
    <><PageTitle sub="Every panel and machine found in the imported files or added by an engineer.">Equipment directory</PageTitle>
      {can("technical:approve") && <div className="mb-4"><Button variant="primary" onClick={() => setForm({ mode: "new" })}><Plus aria-hidden />New equipment</Button></div>}
      <EquipmentDialog target={form} onClose={() => setForm(null)} onSaved={(r) => go(equipmentUrl(r.equipmentId))} />
      <Card>
        <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end" onSubmit={(e) => { e.preventDefault(); set("q", q.trim()); }}>
          <Field label="Name, description or room"><Input value={q} onChange={(e) => setQ(e.target.value)} type="search" /></Field>
          <Field label="Category"><Select value={params.get("category") ?? ""} onChange={(e) => set("category", e.target.value)}><option value="">All</option>{EQUIPMENT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Building"><Select value={params.get("building") ?? ""} onChange={(e) => set("building", e.target.value)}><option value="">All</option>{[["UTB", "Utility building"], ["F10", "Furnace building 10"], ["F20", "Furnace building 20"], ["BAH", "Batch house"], ["DSB", "Distribution building"], ["AWH", "Automated warehouse"], ["GUH", "Guard house"], ["BRG", "Bridges between F10 and Utility"], ["CT1", "Cullet tower 1"], ["GAL", "Gallery"]].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
          <Field label="Location"><Select value={params.get("location") ?? ""} onChange={(e) => set("location", e.target.value)}><option value="">Any</option><option value="known">Documented</option><option value="missing">Unknown</option></Select></Field>
          <Button type="submit" variant="primary">Filter</Button>
        </form>
        <ErrorNote error={error} />
        {!data ? <Loading /> : <><p className="text-sm text-muted">{num(data.total)} items</p>{data.items.length ? <ul className="divide-y">{data.items.map((e) => <EquipmentRow key={e._id} e={e} />)}</ul> : <Empty>Nothing matches these filters. Clear one to see more.</Empty>}<Pager {...data} onPage={(p) => set("page", String(p))} /></>}
      </Card></>
  );
}

const VerifyEquipment = ({ e, what }: { e: EquipmentFull; what: string }) => e.verificationStatus === "verified" ? null : (
  <VerifyButton what={what} title={`Verify ${e.equipmentId}?`} path={`/equipment/${e._id}`} body={{ revision: e.revision }}><p>This confirms the equipment details on record: name, category, voltage, power and function. Its location and circuits are verified separately.</p><p>The app has no button to undo this.</p></VerifyButton>
);

function LocationCard({ e }: { e: EquipmentFull }) {
  const can = useCan(), l = e.location, [note, setNote] = useState(""), [f, setF] = useState({ code: l?.code ?? "", description: l?.description ?? "", wall: e.wall ?? "", reason: "" }), { full } = useDirections();
  const report = useAct(() => post(`/equipment/${e._id}/location-reports`, { note }), () => setNote(""));
  const save = useAct((verify: boolean) => patch(`/equipment/${e._id}/location`, { revision: e.revision, ...f, verify, wall: f.wall === (e.wall ?? "") ? undefined : f.wall || null }));
  const open = e.locationReports.filter((r) => r.status === "open");
  return (
    <Card><CardTitle action={<span className="flex flex-wrap items-center justify-end gap-2">{l ? <StatusBadge status={e.locationVerified ? "verified" : "needs_review"} /> : <Badge tone="warn">Unknown</Badge>}{l && !e.locationVerified && <VerifyButton what="location" title={`Verify the location of ${e.equipmentId}?`} path={`/equipment/${e._id}/location`} body={{ revision: e.revision, code: l.code, description: l.description }}><p>This confirms that someone found it on site at <span className="id">{l.code ?? l.description}</span>.</p>{open.length > 0 && <p>It also closes the open reports of a wrong location.</p>}</VerifyButton>}{can("records:edit") && <EditButton what="location" onClick={() => openSection("edit-location")} />}</span>}>Location</CardTitle>
      {!l ? <Notice>No location is documented for {e.equipmentId}. Ask a colleague who knows the site before searching for it.{e.stated.locationNote && <p className="mt-1">The register only says: “{e.stated.locationNote}”.</p>}</Notice> : <>
        {!e.locationVerified && <Notice className="mb-4">This comes from a document. Nobody has confirmed it on site yet.</Notice>}
        <Facts>
          <Fact label="Location code" value={l.code && (l.building ? <Link className="id text-accent hover:underline" to={locationUrl({ ...l, zone: l.zone ?? e.stated.zone, roof: e.stated.roof })}>{l.code}</Link> : <span className="id">{l.code}</span>)} /><Fact label="Building" value={l.buildingName} /><Fact label="Zone" value={l.zone ?? e.stated.zone} /><Fact label="Level" value={l.levelM === null ? (e.stated.roof ? "Roof" : null) : `${l.levelM > 0 ? "+" : ""}${l.levelM.toFixed(1)} m`} />
          <Fact label="Room" value={e.room?.name ?? e.stated.place ?? l.room} missing="Not specified" /><Fact label="Wall or corridor" value={e.wall && full(e.wall)} prov={e.provenance.wall} /><Fact label="Position, from left to right" value={e.position} prov={e.provenance.position} /><Fact label="As written in the source" value={l.description} />
        </Facts>
        {l.uncertain.length > 0 && <ul className="mt-3 list-disc pl-5 text-sm text-warn-text">{l.uncertain.map((u) => <li key={u}>{u}</li>)}</ul>}
      </>}
      {open.length > 0 && <Notice className="mt-4"><p className="font-medium">Reported as incorrect</p>{open.map((r) => <p key={r._id}>{r.note} <span className="text-muted">({r.byName}, {dateTime(r.at)})</span></p>)}</Notice>}
      <div className="mt-4 space-y-2">
        {can("reports:write") && <More title="Report a wrong location"><form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); report.mutate(undefined); }}><Field label="What did you find on site?"><Textarea required value={note} onChange={(ev) => setNote(ev.target.value)} /></Field><ErrorNote error={report.error} /><Button type="submit" variant="primary" disabled={report.isPending}>Send report</Button></form></More>}
        {can("records:edit") && <More id="edit-location" title="Edit or verify location"><form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); save.mutate(false); }}><Field label="Location code"><Input className="font-mono" value={f.code} onChange={(ev) => setF({ ...f, code: ev.target.value })} /></Field><Field label="Description"><Input value={f.description} onChange={(ev) => setF({ ...f, description: ev.target.value })} /></Field><Field label="Wall or corridor" hint="As seen from the round-about, facing the buildings. A panel that moves to another place loses its old one."><Select value={f.wall} onChange={(ev) => setF({ ...f, wall: ev.target.value })}><option value="">Not known</option><PlaceOptions /></Select></Field><Field label="Reason or evidence"><Input required value={f.reason} onChange={(ev) => setF({ ...f, reason: ev.target.value })} /></Field><ErrorNote error={save.error} /><div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" disabled={save.isPending || !f.reason.trim()}>Save correction</Button><Button disabled={save.isPending || !f.reason.trim()} onClick={() => save.mutate(true)}>Confirmed on site</Button></div></form></More>}
      </div>
    </Card>
  );
}

function Duplicate({ e, d }: { e: EquipmentFull; d: EquipmentFull["possibleDuplicates"][number] }) {
  const can = useCan(), [reason, setReason] = useState(""), merge = useAct(() => post(`/equipment/${e._id}/merge`, { duplicateId: d._id, reason }));
  return <Notice><p><Link className="id text-accent hover:underline" to={equipmentUrl(d.equipmentId)}>{d.equipmentId}</Link> may be the same equipment under another spelling. This is not confirmed.</p>
    {can("records:edit") && <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); merge.mutate(undefined); }}><div className="min-w-0 flex-1 basis-48"><Field label="Evidence that they are the same"><Input required value={reason} onChange={(ev) => setReason(ev.target.value)} /></Field></div><Button type="submit" disabled={merge.isPending}>Merge into {e.equipmentId}</Button></form>}<ErrorNote error={merge.error} /></Notice>;
}

function Overview({ e, onCircuit, onEdit }: { e: EquipmentFull; onCircuit: (id: string) => void; onEdit: () => void }) {
  const can = useCan(), p = e.provenance;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card><CardTitle action={<span className="flex flex-wrap items-center justify-end gap-2"><StatusBadge status={e.verificationStatus} /><VerifyEquipment e={e} what="equipment details" />{can("records:edit") && <EditButton what="equipment details" onClick={onEdit} />}</span>}>Equipment</CardTitle>
        <Facts>
          <Fact label="Identifier" value={<span className="id">{e.equipmentId}</span>} prov={p.equipmentId} /><Fact label="Name" value={e.name} />
          <Fact label="Category" value={e.category} prov={p.category} /><Fact label="Type in the register" value={e.documentedType} />
          <Fact label="Voltage" value={e.voltage ?? e.stated.voltage} prov={p.voltage} /><Fact label="Power stated in the register" value={e.ratedPowerKw ? `${e.ratedPowerKw} kW` : e.stated.power} prov={p.ratedPowerKw} />
          <Fact label="Aliases" value={e.aliases.join(", ")} missing="None" /><Fact label="Outgoing circuits" value={num(e.outgoingCount)} />
        </Facts>
        <dl className="mt-3"><Fact label="Function" value={e.description} /></dl>
        {e.checklist && <p className="mt-3 text-sm text-muted">Undated checklist: installed “{e.checklist.installed ?? "blank"}”, permanent connection “{e.checklist.permanentConnection ?? "blank"}”, switched on “{e.checklist.switchedOn ?? "blank"}”. This is not a live state.</p>}
        <div className="mt-4 flex flex-wrap gap-1.5">{e.sources.map((s) => <SourceTag key={s._id} source={s} />)}</div>
      </Card>
      <LocationCard key={e.revision} e={e} />
      <Card><CardTitle>Supplied by</CardTitle>{e.upstream.length ? <ul className="divide-y">{e.upstream.map((c) => <CircuitLine key={c._id} c={c} end="from" onOpen={onCircuit} />)}</ul> : <Empty>No upstream supply is documented. That does not mean there is none.</Empty>}</Card>
      <Card><CardTitle>Photographs</CardTitle><Photos id={e._id} /></Card>
    </div>
  );
}
function Photos({ id }: { id: string }) {
  const { data } = useGet<Page<Doc>>(`/equipment/${id}/documents?limit=100`), photos = data?.items.filter((d) => d.mime.startsWith("image/") && d.approvalStatus === "approved") ?? [];
  return photos.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{photos.map((d) => <a key={d._id} href={`/api/documents/${d._id}/file`} target="_blank" rel="noreferrer"><img src={`/api/documents/${d._id}/file`} alt={d.title} loading="lazy" className="aspect-square w-full rounded-md border object-cover" /></a>)}</div> : <Empty>No approved photographs yet. Engineers add them in Records, electricians attach them to a fault report.</Empty>;
}

function Electrical({ e, onCircuit }: { e: EquipmentFull; onCircuit: (id: string) => void }) {
  const go = useNavigate();
  return (
    <div className="space-y-4">
      <Card><CardTitle>Network</CardTitle><Network id={e.equipmentId} onEquipment={(l) => go(equipmentUrl(l, "electrical"))} onCircuit={onCircuit} /></Card>
      <Card><CardTitle>Incoming supply</CardTitle>{e.upstream.length ? <ul className="divide-y">{e.upstream.map((c) => <CircuitLine key={c._id} c={c} end="from" onOpen={onCircuit} />)}</ul> : <Empty>No upstream supply is documented.</Empty>}</Card>
      <OutgoingCircuits id={e.equipmentId} onCircuit={onCircuit} />
    </div>
  );
}

interface Fault { _id: string; circuitName?: string | null; symptom: Symptom; observations: string; alarmCodes: string[]; measurements: { quantity: string; value: string; unit: string }[]; authorizationReference: string | null; correctiveAction: string | null; retestResult: string | null; status: string; reportedByName: string; createdAt: string }
export function FaultCard({ f, children }: { f: Fault; children?: React.ReactNode }) {
  const can = useCan(), [a, setA] = useState({ correctiveAction: f.correctiveAction ?? "", retestResult: f.retestResult ?? "" }), save = useAct((status: string) => patch(`/fault-reports/${f._id}`, { ...a, status })), photo = useAct((file: File) => { const b = new FormData(); b.set("file", file); return api(`/fault-reports/${f._id}/photos`, { method: "POST", body: b }); });
  return <li className="space-y-2 py-3 text-sm"><div className="flex flex-wrap items-center gap-2">{children}{f.circuitName && <span className="min-w-0 break-words font-medium">{f.circuitName}</span>}<strong>{SYMPTOMS[f.symptom]}</strong><StatusBadge status={f.status} /><span className="text-muted">{f.reportedByName}, {dateTime(f.createdAt)}</span></div><p className="whitespace-pre-wrap break-words">{f.observations}</p>
    {f.alarmCodes.length > 0 && <p>Alarm codes: <span className="font-mono">{f.alarmCodes.join(", ")}</span></p>}{f.measurements.length > 0 && <p>Measured under {f.authorizationReference}: {f.measurements.map((m) => `${m.quantity} ${m.value} ${m.unit}`).join("; ")}</p>}
    {f.status === "resolved" ? <p className="text-muted">{[f.correctiveAction, f.retestResult && `Retest: ${f.retestResult}`].filter(Boolean).join(" · ")}</p> : can("reports:write") && <More title="Update"><div className="space-y-3"><Field label="Corrective action"><Textarea value={a.correctiveAction} onChange={(e) => setA({ ...a, correctiveAction: e.target.value })} /></Field><Field label="Retest result"><Input value={a.retestResult} onChange={(e) => setA({ ...a, retestResult: e.target.value })} /></Field><ErrorNote error={save.error} /><div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => save.mutate("in_progress")}>Save, still in progress</Button><Button size="sm" variant="primary" disabled={!a.correctiveAction.trim()} onClick={() => save.mutate("resolved")}>Close as resolved</Button></div>
      <Field label="Add a photograph" hint="An engineer approves it before others see it"><Input type="file" accept="image/png,image/jpeg,image/webp" className="py-2" disabled={photo.isPending} onChange={(e) => { const x = e.target.files?.[0]; if (x) photo.mutate(x); e.target.value = ""; }} /></Field><ErrorNote error={photo.error} />{photo.isSuccess && <p role="status" className="text-ok-text">Photograph sent for approval.</p>}</div></More>}</li>;
}

interface Guide { _id: string; title: string; steps: string[]; sourceReference: string; approvalStatus: string; approvedByName: string | null }
function GuideAdmin({ symptom, drafts }: { symptom: Symptom; drafts: Guide[] }) {
  const [key, setKey] = useState(0), add = useAct((b: object) => post("/diagnostic-guides", b), () => setKey(key + 1)), approve = useAct((id: string) => post(`/diagnostic-guides/${id}/approve`));
  return <div className="mt-4 space-y-3">{drafts.map((g) => <div key={g._id} className="rounded-md border p-3 text-sm"><p className="font-semibold">Draft: {g.title}</p><p className="text-muted">Source: {g.sourceReference}. Electricians cannot see drafts.</p><ol className="my-2 list-decimal pl-5">{g.steps.map((s, i) => <li key={i}>{s}</li>)}</ol><Button size="sm" onClick={() => approve.mutate(g._id)}>Approve guidance</Button></div>)}<ErrorNote error={approve.error} />
    <More title="Write guidance for this symptom"><form key={key} className="space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); add.mutate({ symptom, title: f.get("title"), sourceReference: f.get("source"), steps: String(f.get("steps")).split("\n").map((s) => s.trim()).filter(Boolean) }); }}><Field label="Title"><Input name="title" required /></Field><Field label="Source document or procedure"><Input name="source" required /></Field><Field label="Steps" hint="One step per line"><Textarea name="steps" required rows={5} /></Field><ErrorNote error={add.error} /><Button type="submit" disabled={add.isPending}>Save as draft</Button></form></More></div>;
}

function Diagnosis({ e }: { e: EquipmentFull }) {
  const can = useCan(), [symptom, setSymptom] = useState<Symptom | "">(""), [sent, setSent] = useState(false);
  const guides = useGet<{ items: Guide[] }>(symptom ? `/diagnostic-guides?symptom=${symptom}` : null);
  const faults = useGet<Page<Fault>>(can("reports:read") ? `/equipment/${e._id}/fault-reports` : null), docs = useGet<Page<Doc>>(`/equipment/${e._id}/documents`);
  const form = useForm({ defaultValues: { observations: "", alarms: "", quantity: "", value: "", unit: "", authorizationReference: "" } });
  const send = useAct((v: any) => post("/fault-reports", v), () => { form.reset(); setSent(true); });
  const submit = form.handleSubmit((v) => {
    setSent(false);
    const parsed = faultReportSchema.safeParse({ equipmentId: e._id, symptom, observations: v.observations, alarmCodes: v.alarms.split(",").map((s) => s.trim()).filter(Boolean), measurements: v.value ? [{ quantity: v.quantity, value: v.value, unit: v.unit }] : [], authorizationReference: v.authorizationReference });
    if (!parsed.success) { for (const i of parsed.error.issues) form.setError((i.path[0] === "measurements" ? "value" : i.path[0]) as any, { message: i.path[0] === "measurements" ? "Fill in quantity, value and unit" : i.message }); return; }
    send.mutate(parsed.data);
  });
  const err = form.formState.errors, approved = guides.data?.items.filter((g) => g.approvalStatus === "approved") ?? [];
  return (
    <div className="space-y-4">
      <Notice tone="bad"><strong>Before any work:</strong> get site authorization and apply lockout/tagout. Prove the circuit dead with an approved tester. Never bypass protection. Nothing on this page authorizes energization, and past test results do not show that equipment is safe now.</Notice>
      <Card><CardTitle>1. Choose the symptom</CardTitle><Select aria-label="Symptom" value={symptom} onChange={(ev) => { setSymptom(ev.target.value as Symptom); setSent(false); }}><option value="">Select a symptom</option>{Object.entries(SYMPTOMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Card>
      <Card><CardTitle>2. Check what is documented</CardTitle>
        <div className="grid gap-5 lg:grid-cols-2">
          <div><h3 className="mb-2 text-sm font-semibold">Documented facts</h3><ul className="space-y-2 text-sm"><li>Location: {e.location ? <>{e.location.code ?? e.location.description}{!e.locationVerified && <span className="text-warn-text"> (not verified on site)</span>}</> : "unknown"}</li>
            {e.upstream.map((c) => <li key={c._id}>{!c.incomerRow && "Fed from "}{c.incomerRow ? c.destinationText : c.assumedSupply ? <>{c.destinationText}{c.verificationStatus !== "verified" && " (supply not verified)"}</> : <Link className="id text-accent hover:underline" to={equipmentUrl(c.source!.equipmentId)}>{c.source!.equipmentId}</Link>}{c.documentedSupply && c.verificationStatus !== "verified" && (c.supplyBasis === "site_owner" ? " (from the site owner, not verified)" : " (documented, not verified)")}{c.standby && " (standby supply)"}, feeder <span className="id">{c.feederReference ?? "not recorded"}</span>{c.cable && (cableText(c.cable) ?? c.cable.rawSize ?? c.cable.cableType) && <>, cable {cableText(c.cable) ?? c.cable.rawSize ?? c.cable.cableType}</>}{c.protection?.ratedCurrentA && <>, recorded protection {c.protection.ratedCurrentA} A</>}. Last test: <TestSummary test={c.latestTest} /> <SourceTag source={c.sourceRecord} /></li>)}
            {docs.data?.items.filter((d) => d.approvalStatus === "approved").map((d) => <li key={d._id}><a className="text-accent hover:underline" href={`/api/documents/${d._id}/file`} target="_blank" rel="noreferrer">{d.title}</a> ({d.type})</li>)}</ul></div>
          <div><h3 className="mb-2 text-sm font-semibold">Missing evidence</h3><ul className="list-disc space-y-1 pl-5 text-sm text-warn-text">{[!e.location && "Location", e.location && !e.locationVerified && "On-site confirmation of the location", !e.upstream.length && "Upstream supply", e.upstream.some((c) => !c.incomerRow && !c.protection?.deviceType) && "Type of the upstream protective device", e.upstream.some((c) => !c.incomerRow && !c.latestTest) && "Insulation test of the supply cable", !docs.data?.items.some((d) => d.approvalStatus === "approved") && "Approved schematics or manuals"].filter(Boolean).map((m) => <li key={String(m)}>{m}</li>)}</ul></div>
        </div></Card>
      <Card><CardTitle>3. Follow approved guidance</CardTitle>{!symptom ? <Empty>Choose a symptom to see its guidance.</Empty> : approved.length ? approved.map((g) => <div key={g._id} className="mb-4 last:mb-0"><h3 className="font-semibold">{g.title}</h3><p className="mb-2 text-xs text-muted">Recommendation from {g.sourceReference}. Approved by {g.approvedByName}.</p><ol className="list-decimal space-y-1 pl-5 text-sm">{g.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>) : <Empty>No approved guidance exists for this symptom. Follow the site procedure and ask the responsible engineer.</Empty>}{symptom && can("technical:approve") && <GuideAdmin symptom={symptom} drafts={guides.data?.items.filter((g) => g.approvalStatus === "draft") ?? []} />}</Card>
      {can("reports:write") && <Card><CardTitle>4. Record what you found</CardTitle>
        <form className="grid gap-3 sm:grid-cols-3" onSubmit={submit} noValidate>
          <div className="sm:col-span-3"><Field label="Observations" error={err.observations?.message}><Textarea {...form.register("observations")} /></Field></div>
          <div className="sm:col-span-3"><Field label="Alarm codes" hint="Separate with commas"><Input {...form.register("alarms")} /></Field></div>
          <Field label="Measured quantity" error={err.value?.message}><Input placeholder="e.g. U L1-L2" {...form.register("quantity")} /></Field><Field label="Value"><Input inputMode="decimal" {...form.register("value")} /></Field><Field label="Unit"><Input placeholder="V" {...form.register("unit")} /></Field>
          <div className="sm:col-span-3"><Field label="Work permit or LOTO reference" hint="Required when you record a measurement" error={err.authorizationReference?.message}><Input {...form.register("authorizationReference")} /></Field></div>
          <div className="space-y-3 sm:col-span-3"><ErrorNote error={send.error} />{sent && <p role="status" className="text-sm text-ok-text">Fault report saved.</p>}{!symptom && <p className="text-sm text-muted">Choose a symptom in step 1 first.</p>}<Button type="submit" variant="primary" disabled={!symptom || send.isPending}>Save fault report</Button></div>
        </form></Card>}
      {can("reports:read") && <Card><CardTitle>Fault history</CardTitle>{faults.data?.items.length ? <ul className="divide-y">{faults.data.items.map((f) => <FaultCard key={`${f._id}${f.status}`} f={f} />)}</ul> : <Empty>No faults have been reported for this equipment.</Empty>}</Card>}
    </div>
  );
}

function Records({ e }: { e: EquipmentFull }) {
  const can = useCan(), docs = useGet<Page<Doc>>(`/equipment/${e._id}/documents?limit=100`), work = useGet<Page<any>>(can("reports:read") ? `/equipment/${e._id}/maintenance-records` : null);
  const tested = useGet<Page<CircuitFull>>(`/equipment/${e._id}/circuits?limit=200`);
  const form = useForm({ resolver: zodResolver(maintenanceSchema) as any, defaultValues: { equipmentId: e._id, type: "work order", title: "", details: "", workOrder: "", status: "open" } as any });
  const add = useAct((v: any) => post("/maintenance-records", v), () => form.reset()), done = useAct((id: string) => post(`/maintenance-records/${id}/complete`));
  const tests = [...e.upstream, ...(tested.data?.items ?? [])].filter((c) => c.latestTest), [open, setOpen] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Card><CardTitle>Documents</CardTitle><DocumentList docs={docs.data?.items} />{can("documents:upload") && <div className="mt-4"><UploadDocument equipmentId={e._id} /></div>}</Card>
      <Card><CardTitle>Insulation test history</CardTitle><p className="mb-2 text-sm text-muted">Historical results of circuits to and from this equipment. Open a circuit to see all its tests.</p>{tests.length ? <ul className="max-h-[32rem] divide-y overflow-y-auto">{tests.map((c) => <CircuitRow key={c._id} c={c} onOpen={setOpen} showRoute />)}</ul> : <Empty>No insulation tests are recorded for these circuits.</Empty>}</Card>
      {can("reports:read") && <Card><CardTitle>Maintenance</CardTitle>{work.data?.items.length ? <ul className="divide-y">{work.data.items.map((m) => <li key={m._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><p className="flex flex-wrap items-center gap-2"><strong>{m.title}</strong><Badge>{m.type}</Badge><StatusBadge status={m.status} /></p><p className="text-muted">{[m.workOrder, m.recordedByName, date(m.performedAt ?? m.createdAt)].filter(Boolean).join(" · ")}</p>{m.details && <p className="whitespace-pre-wrap">{m.details}</p>}</div>{m.status === "open" && <Button size="sm" onClick={() => done.mutate(m._id)}>Mark completed</Button>}</li>)}</ul> : <Empty>No maintenance has been recorded.</Empty>}
        <div className="mt-4"><More title="Add a maintenance record"><form className="grid gap-3 sm:grid-cols-2" onSubmit={form.handleSubmit((v) => add.mutate(v))} noValidate>
          <Field label="Title" error={form.formState.errors.title?.message as string}><Input {...form.register("title")} /></Field><Field label="Type"><Select {...form.register("type")}>{MAINTENANCE_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field><Field label="Work order number"><Input {...form.register("workOrder")} /></Field><Field label="Status"><Select {...form.register("status")}><option value="open">Open</option><option value="completed">Completed</option></Select></Field>
          <div className="sm:col-span-2"><Field label="Details"><Textarea {...form.register("details")} /></Field></div><div className="space-y-3 sm:col-span-2"><ErrorNote error={add.error} /><Button type="submit" variant="primary" disabled={add.isPending}>Add record</Button></div></form></More></div></Card>}
      <CircuitDrawer id={open} onClose={() => setOpen(null)} />
    </div>
  );
}

const TABS = [["overview", "Overview"], ["electrical", "Electrical"], ["diagnosis", "Diagnosis"], ["records", "Records"]] as const;
export function EquipmentPage() {
  const can = useCan(), go = useNavigate(), [form, setForm] = useState<FormTarget | null>(null);
  const { id = "" } = useParams(), [params, setParams] = useSearchParams(), { data: e, error } = useGet<EquipmentFull>(`/equipment/${encodeURIComponent(id)}`);
  const tab = TABS.some(([k]) => k === params.get("tab")) ? params.get("tab")! : "overview";
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); setParams(n, { replace: k === "circuit" }); };
  if (error) return <ErrorNote error={error} />;
  if (!e) return <Loading />;
  return (
    <>
      <header className="mb-4"><h1 className="id text-2xl">{e.equipmentId}</h1><p className="mt-1 text-muted">{e.description ?? e.name ?? "No description recorded"}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><Badge>{e.category}</Badge><StatusBadge status={e.verificationStatus} /><VerifyEquipment e={e} what="this equipment" />{can("records:edit") && tab !== "overview" && <EditButton what="this equipment" onClick={() => setForm({ mode: "edit", id: e._id })} />}{can("technical:approve") && <Button size="sm" onClick={() => setForm({ mode: "copy", id: e._id })}><Copy aria-hidden />Duplicate</Button>}{e.openFaults > 0 && <Badge tone="bad">{e.openFaults} open {e.openFaults === 1 ? "fault" : "faults"}</Badge>}{e.sources[0] && <span className="text-xs text-muted">Source: {rowRef(e.sources[0])}</span>}</div>
        <div className="mt-3 space-y-2"><Flags flags={e.flags} />{e.possibleDuplicates.map((d) => <Duplicate key={d._id} e={e} d={d} />)}</div></header>
      <Tabs.Root value={tab} onValueChange={(v) => set("tab", v)}>
        <Tabs.List aria-label="Equipment details" className="mb-4 grid grid-cols-4 border-b">{TABS.map(([k, label]) => <Tabs.Trigger key={k} value={k} className="-mb-px min-h-12 border-b-2 border-transparent px-1 text-[13px] font-semibold text-muted hover:text-text data-[state=active]:border-accent data-[state=active]:text-text sm:text-sm">{label}</Tabs.Trigger>)}</Tabs.List>
        <Tabs.Content value="overview"><Overview e={e} onCircuit={(c) => set("circuit", c)} onEdit={() => setForm({ mode: "edit", id: e._id })} /></Tabs.Content>
        <Tabs.Content value="electrical"><Electrical key={e._id} e={e} onCircuit={(c) => set("circuit", c)} /></Tabs.Content>
        <Tabs.Content value="diagnosis"><Diagnosis key={e._id} e={e} /></Tabs.Content>
        <Tabs.Content value="records"><Records key={e._id} e={e} /></Tabs.Content>
      </Tabs.Root>
      <EquipmentDialog target={form} onClose={() => setForm(null)} onSaved={(r) => { if (r.equipmentId !== e.equipmentId) go(equipmentUrl(r.equipmentId), { replace: r._id === e._id }); }} />
      <CircuitDrawer id={params.get("circuit")} onClose={() => set("circuit", null)} />
    </>
  );
}
