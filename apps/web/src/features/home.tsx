import { useState } from "react";
import { FileText, Search, Share2, Wrench } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Circuit, CircuitFull, EquipmentSummary, Page } from "@/services/api.ts";
import { cableText, date, num, testValue } from "@/services/format.ts";
import { useCan, useGet } from "@/hooks/index.ts";
import { Badge, Button, buttonClass, Card, CardTitle, Empty, ErrorNote, Input, Loading, PageTitle, Pager, Select, cn } from "@/components/ui.tsx";
import { CircuitRoute, CircuitRow, equipmentUrl, EquipmentRow, LocationLine, SourceTag, levelText, locationUrl } from "@/components/records.tsx";
import { CircuitDrawer } from "./circuit-drawer.tsx";
import { FaultCard } from "./equipment.tsx";
import type { SiteMap } from "./site-layout.ts";
import { SiteModel, spotUrl } from "./site-model.tsx";

export function SearchBox({ initial = "", autoFocus }: { initial?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState(initial), go = useNavigate();
  return <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`); }}><div className="relative min-w-0 flex-1"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" /><Input autoFocus={autoFocus} type="search" aria-label="Search all records" className="min-h-12 pl-10 text-base" placeholder="Panel, feeder, machine, cable, room" value={q} onChange={(e) => setQ(e.target.value)} /></div><Button type="submit" variant="primary" className="min-h-12">Search</Button></form>;
}

interface Dash { equipment: number; circuits: number; connections: number; missingLocations: number; unverifiedLocations: number; tests: number; testsNeedingReview: number; openMaintenanceIssues: number; categories: { category: string; count: number }[]; unlinkedDestinations: number; possibleDuplicates: { _id: string; equipmentId: string }[][]; pendingDocuments: number }
function SiteCard() {
  const { data, error } = useGet<SiteMap>("/locations/map"), go = useNavigate();
  return <Card className={cn("mt-6")}><CardTitle>Site in 3D</CardTitle><p className="mb-3 text-sm text-muted">Choose buildings and levels at the top right to see only those. Select a name or a square in the picture to open it.</p><ErrorNote error={error} />{data ? <SiteModel map={data} onPick={(s) => go(spotUrl(s))} /> : !error && <Loading />}</Card>;
}
export function DashboardPage() {
  const { data: d, error } = useGet<Dash>("/dashboard"), can = useCan();
  const actions = [["/equipment", Search, "Find equipment"], ["/network", Share2, "Explore network"], ["/faults", Wrench, can("reports:write") ? "Start fault investigation" : "Fault investigation"], ["/documents", FileText, "View documents"]] as const;
  return (
    <>
      <PageTitle sub="Search by anything printed on a panel, a cable or a drawing.">Find it, see what feeds it</PageTitle>
      <SearchBox />
      <nav aria-label="Quick actions" className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">{actions.map(([to, Icon, label]) => <Link key={to} to={to} className={buttonClass({ className: "h-auto justify-start py-2 text-left" })}><Icon aria-hidden />{label}</Link>)}</nav>
      <SiteCard />
      <ErrorNote error={error} />
      {!d ? <Loading /> : <div className="mt-6 grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="grid gap-4"><Card><CardTitle>What is on record</CardTitle><dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">{([["Equipment", d.equipment, "/equipment"], ["Circuits", d.circuits, "/circuits"], ["Documented connections", d.connections, "/network"], ["Missing locations", d.missingLocations, "/equipment?location=missing"], ["Historical results to review", d.testsNeedingReview, "/circuits?test=review"], ["Open maintenance issues", d.openMaintenanceIssues, "/faults"]] as const).map(([label, n, to]) => <div key={label}><dt className="text-sm text-muted">{label}</dt><dd><Link to={to} className="font-mono text-2xl font-semibold hover:text-accent hover:underline">{num(n)}</Link></dd></div>)}</dl></Card>
        <Card><CardTitle>Equipment by category</CardTitle><ul className="flex flex-wrap gap-2">{d.categories.map((c) => <li key={c.category}><Link className={buttonClass({ size: "sm" })} to={`/equipment?category=${encodeURIComponent(c.category)}`}>{c.category} <span className="font-mono text-muted">{c.count}</span></Link></li>)}</ul></Card></div>
        <Card><CardTitle>Needs attention</CardTitle><ul className="space-y-3 text-sm"><li><strong>{num(d.unverifiedLocations)}</strong> documented locations have not been confirmed on site.</li><li><strong>{num(d.unlinkedDestinations)}</strong> circuits lead to a load that is not registered as equipment.</li>{can("pending:read") && <li><Link className="text-accent hover:underline" to="/documents"><strong>{num(d.pendingDocuments)}</strong> documents await approval.</Link></li>}
          {d.possibleDuplicates.length > 0 && <li><p className="mb-1">These names may be the same equipment:</p><ul className="space-y-1">{d.possibleDuplicates.map((p) => <li key={p[0]!._id} className="flex flex-wrap gap-x-3">{p.map((x) => <Link key={x._id} className="id text-accent hover:underline" to={equipmentUrl(x.equipmentId)}>{x.equipmentId}</Link>)}</li>)}</ul></li>}</ul></Card>
      </div>}
    </>
  );
}

function CircuitHit({ c, onOpen }: { c: Circuit; onOpen: (id: string) => void }) {
  const t = c.latestTest;
  return <li><Card className="space-y-3"><div className="flex flex-wrap items-center gap-2"><span className="id text-lg">{c.feederReference ?? "No reference"}</span>{c.exact && <Badge tone="accent">Exact match</Badge>}<SourceTag source={c.sourceRecord} /></div><CircuitRoute c={c} />
    <dl className="grid gap-3 text-sm min-[400px]:grid-cols-2 lg:grid-cols-4"><div><dt className="text-xs text-muted">Cable</dt><dd>{[c.cable?.cableType, cableText(c.cable) ?? c.cable?.rawSize].filter(Boolean).join(" · ") || "Not recorded"}</dd></div><div><dt className="text-xs text-muted">Recorded protection</dt><dd>{c.protection?.ratedCurrentA ? `${c.protection.ratedCurrentA} A` : String(c.protection?.provenance.ratedCurrentA?.raw ?? "Not recorded")}{c.protection && !c.protection.deviceType && <span className="block text-xs text-muted">Device type not verified</span>}</dd></div><div><dt className="text-xs text-muted">Historical insulation test</dt><dd>{t ? `${t.recordedResult ?? "Unclear"}${testValue(t) ? `, ${testValue(t)}` : ""}` : "Not recorded"}{t && <span className="block text-xs text-muted">{date(t.testDate) ?? "No valid date"}</span>}</dd></div><div><dt className="text-xs text-muted">Destination location</dt><dd>{c.destination ? <LocationLine location={c.destination.location} verified={c.destination.locationVerified} /> : "Not registered"}</dd></div></dl>
    <div className="flex flex-wrap gap-2">{c.source && <Link className={buttonClass({ size: "sm" })} to={equipmentUrl(c.source.equipmentId)}>View source panel</Link>}{c.destination && <Link className={buttonClass({ size: "sm" })} to={equipmentUrl(c.destination.equipmentId)}>View destination</Link>}<Button size="sm" onClick={() => onOpen(c._id)}>Electrical details</Button><Button size="sm" onClick={() => { onOpen(c._id); setTimeout(() => document.getElementById("tests")?.scrollIntoView({ block: "start" }), 400); }}>Test history</Button></div></Card></li>;
}
interface Room { building: string | null; buildingName: string | null; zone: string | null; levelM: number | null; room: string | null; place: string; roof?: boolean; count: number }
export function SearchPage() {
  const [params] = useSearchParams(), q = params.get("q") ?? "", [open, setOpen] = useState<string | null>(null), { data, error } = useGet<{ equipment: EquipmentSummary[]; circuits: Circuit[]; rooms: Room[] }>(q ? `/search?q=${encodeURIComponent(q)}` : null);
  return <><h1 className="sr-only">Search</h1><SearchBox key={q} initial={q} /><div className="mt-5 space-y-6"><ErrorNote error={error} />{q && !data && !error && <Loading />}
    {data && !data.equipment.length && !data.circuits.length && !data.rooms.length && <Empty>Nothing matches “{q}”. Try part of the reference, or a word from the machine name.</Empty>}
    {!!data?.rooms.length && <Card><CardTitle>Rooms and places</CardTitle><ul className="divide-y">{data.rooms.map((r) => <li key={[r.building, r.zone, r.levelM, r.place].join()}><Link to={locationUrl(r)} className="group flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="font-medium text-accent group-hover:underline">{r.place}</span>{r.room && <span className="font-mono text-xs text-muted">{r.room}</span>}<span className="text-muted">{[r.buildingName, r.zone, r.levelM === null ? (r.roof ? "Roof" : null) : `${levelText(r.levelM)} m`].filter(Boolean).join(", ")}: {num(r.count)} {r.count === 1 ? "item" : "items"}</span></Link></li>)}</ul></Card>}
    {!!data?.equipment.length && <Card><CardTitle>Equipment</CardTitle><ul className="divide-y">{data.equipment.map((e) => <EquipmentRow key={e._id} e={e} />)}</ul></Card>}
    {!!data?.circuits.length && <section><h2 className="mb-3 font-semibold">Circuits</h2><ul className="space-y-3">{data.circuits.map((c) => <CircuitHit key={c._id} c={c} onOpen={setOpen} />)}</ul></section>}</div><CircuitDrawer id={open} onClose={() => setOpen(null)} /></>;
}
export function CircuitsPage() {
  const [params, setParams] = useSearchParams(), [open, setOpen] = useState<string | null>(null), { data, error } = useGet<Page<CircuitFull>>(`/circuits?${params}`);
  return <><PageTitle sub="All feeder records from the imported workbooks.">Circuits</PageTitle><Card><Select aria-label="Filter circuits" value={params.get("flag") === "no_feeder_reference" ? "nofeeder" : params.get("flag") === "no_destination_recorded" ? "noload" : params.get("test") ?? ""} onChange={(e) => setParams(e.target.value === "nofeeder" ? { flag: "no_feeder_reference" } : e.target.value === "noload" ? { flag: "no_destination_recorded" } : e.target.value ? { test: e.target.value } : {})}><option value="">All circuits</option><option value="review">Historical test needs review</option><option value="nofeeder">No feeder number</option><option value="noload">No destination recorded</option><option value="nok">Test recorded as NOK</option></Select><ErrorNote error={error} />{!data ? <Loading /> : <><p className="mt-3 text-sm text-muted">{num(data.total)} circuits</p><ul className="divide-y">{data.items.map((c) => <CircuitRow key={c._id} c={c} onOpen={setOpen} showRoute />)}</ul><Pager {...data} onPage={(p) => { const n = new URLSearchParams(params); n.set("page", String(p)); setParams(n); }} /></>}</Card><CircuitDrawer id={open} onClose={() => setOpen(null)} /></>;
}
export function FaultsPage() {
  const can = useCan(), go = useNavigate(), [id, setId] = useState(""), { data, error } = useGet<Page<any>>(can("reports:read") ? "/fault-reports?limit=50" : null);
  return <><PageTitle sub="Start from the equipment, so its supply, protection and documents are at hand.">Fault investigation</PageTitle><div className="space-y-4"><Card><form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (id.trim()) go(equipmentUrl(id.trim(), "diagnosis")); }}><label className="min-w-0 flex-1 basis-48 text-sm"><span className="mb-1 block font-medium">Equipment identifier</span><Input className="font-mono" value={id} onChange={(e) => setId(e.target.value)} placeholder="UT-DPG.3" /></label><Button type="submit" variant="primary">Start investigation</Button></form></Card>
    {can("reports:read") && <Card><CardTitle>Reported faults</CardTitle><ErrorNote error={error} />{data?.items.length ? <ul className="divide-y">{data.items.map((f) => <FaultCard key={`${f._id}${f.status}`} f={f}><Link className="id text-accent hover:underline" to={equipmentUrl(f.equipmentName ?? "", "diagnosis")}>{f.equipmentName}</Link></FaultCard>)}</ul> : <Empty>No faults have been reported.</Empty>}</Card>}</div></>;
}
