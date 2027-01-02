import { useState } from "react";
import { Link } from "react-router";
import { DEVICE_TYPES } from "@utilitytech/shared/types";
import { api, patch, post, type CircuitFull, type EquipmentSummary, type Test } from "@/services/api.ts";
import { cableText, date, flagText, testValue } from "@/services/format.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { buttonClass, Button, Drawer, EditButton, Empty, ErrorNote, Field, Input, Loading, More, openSection, Select, StatusBadge } from "@/components/ui.tsx";
import { CircuitRoute, equipmentUrl, Fact, Facts, FedSelect, Flags, LOAD_HINT, loadIsOpen, LoadInput, RemoveCircuit, SourceTag, VerifyButton, VOLTAGE_HINT, wordsBefore } from "@/components/records.tsx";

export function TestHistory({ tests }: { tests: Test[] }) {
  if (!tests.length) return <Empty>No insulation test is recorded for this circuit.</Empty>;
  return (
    <>
      <p className="mb-2 text-sm text-muted">Historical records, newest first. They do not describe the present condition of the cable.</p>
      <ol className="divide-y rounded-md border">
        {tests.map((t) => (
          <li key={t._id} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><strong>{t.recordedResult === "NOT_APPLICABLE" ? "Not applicable" : t.recordedResult ?? "Result unclear"}</strong><span>{testValue(t) ?? "No readable value"}</span><span className="text-muted">{date(t.testDate) ?? "No valid date"}</span><SourceTag source={t.sourceRecord} /></div>
            {t.flags.length > 0 && <p className="text-warn-text">{t.flags.map(flagText).join(". ")}. Source text: <span className="font-mono">{[t.rawResult, t.rawValue, t.rawDate].filter(Boolean).join(" | ")}</span></p>}
            {(t.testVoltage || t.instrument || t.technician || t.remarks) && <p className="text-muted">{[t.testVoltage && `${t.testVoltage} V`, t.instrument, t.technician, t.remarks].filter(Boolean).join(" · ")}</p>}
          </li>
        ))}
      </ol>
    </>
  );
}

const CABLE = [["cableType", "Cable type"], ["conductorCount", "Conductors", 1], ["crossSectionMm2", "Cross-section (mm²)", 1], ["peMm2", "Separate PE (mm²)", 1], ["lengthM", "Length (m)", 1], ["route", "Route"], ["termination", "Termination"], ["installationMethod", "Installation method"]] as const;
const PROTECTION = [["ratedCurrentA", "Rated current (A)", 1], ["poles", "Poles", 1], ["breakingCapacityKa", "Breaking capacity (kA)", 1], ["manufacturer", "Manufacturer"], ["model", "Model"]] as const;

/** A registered destination has its own location. Any other load can have one in words. */
const hasOwnPlace = (c: CircuitFull) => c.kind === "load" && !c.destination && !c.assumedSupply;

function Review({ c }: { c: CircuitFull }) {
  const can = useCan(), [reason, setReason] = useState(""), start: Record<string, string> = { feeder: c.feederReference ?? "", device: c.protection?.deviceType ?? "", dest: c.destination?.equipmentId ?? "", load: c.destinationText ?? "", fed: c.fedType ?? "", place: c.destinationPlace ?? "", voltage: c.voltage ?? "" };
  for (const [k] of CABLE) start[`cable.${k}`] = String(c.cable?.[k] ?? "");
  for (const [k] of PROTECTION) start[`protection.${k}`] = String(c.protection?.[k] ?? "");
  const [f, setF] = useState(start), bind = (k: string) => ({ value: f[k]!, onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const save = useAct(async (verify: boolean) => {
    // Only fields that were changed are sent, so untouched values keep their source.
    const body: any = { revision: c.revision, reason }, edited = (k: string) => f[k]!.trim() !== start[k];
    if (edited("feeder")) body.feederReference = f.feeder!.trim() || null;
    if (edited("dest")) body.destinationEquipmentId = f.dest!.trim() ? (await api<EquipmentSummary>(`/equipment/${encodeURIComponent(f.dest!.trim())}`))._id : null;
    if (edited("load")) body.destinationText = f.load!.trim() || null;
    if (edited("fed")) body.fedType = f.fed || null;
    if (edited("place")) body.destinationPlace = f.place!.trim() || null;
    if (edited("voltage")) body.voltage = f.voltage!.trim() || null;
    if (edited("device")) body.protection = { deviceType: f.device || null };
    for (const [part, fields] of [["cable", CABLE], ["protection", PROTECTION]] as const) for (const [k, , numeric] of fields) if (edited(`${part}.${k}`)) { const v = f[`${part}.${k}`]!.trim(); body[part] = { ...body[part], [k]: v === "" ? null : numeric ? Number(v) : v }; }
    if (verify) body.verify = true;
    return patch(`/circuits/${c._id}`, body);
  }, () => setReason(""));
  const inputs = (part: string, fields: readonly (readonly [string, string, 1?])[]) => fields.map(([k, label, numeric]) => <Field key={k} label={label}><Input {...(numeric ? { type: "number", min: 0, step: "any" } : {})} {...bind(`${part}.${k}`)} /></Field>);
  const [t, setT] = useState({ testDate: "", value: "", op: ">", result: "OK", instrument: "", technician: "" });
  const add = useAct(() => post(`/circuits/${c._id}/insulation-tests`, { testDate: t.testDate, resistanceMOhm: t.value ? Number(t.value) : null, resistanceOperator: t.value ? t.op : null, recordedResult: t.result, instrument: t.instrument, technician: t.technician, remarks: null }), () => setT({ ...t, testDate: "", value: "" }));
  return (
    <>
      {can("records:edit") && <More id="edit-circuit" title="Edit this circuit">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(false); }}>
          <Field label="Feeder number" hint="As printed on the panel"><Input {...bind("feeder")} maxLength={60} className="font-mono" /></Field>
          {!c.documentedSupply && <Field label="Destination equipment" hint="Its exact identifier, or empty if it is not registered"><Input {...bind("dest")} className="font-mono" /></Field>}
          {loadIsOpen(c) && <Field label="What is it?" hint="A panel that is not registered yet is added to Equipment"><FedSelect value={f.fed!} onChange={(fed) => setF({ ...f, fed })} /></Field>}
          {loadIsOpen(c) && <div className="sm:col-span-2"><Field label="Load or panel" hint={LOAD_HINT}><LoadInput value={f.load!} onChange={(load) => setF({ ...f, load })} /></Field></div>}
          {hasOwnPlace(c) && <div className="sm:col-span-2"><Field label="Destination location" hint="Where the load stands, for example Batch house, under silo 3011"><Input {...bind("place")} maxLength={200} /></Field></div>}
          <Field label="Voltage" hint={VOLTAGE_HINT}><Input {...bind("voltage")} maxLength={20} /></Field>
          <h4 className="font-semibold sm:col-span-2">Cable</h4>{inputs("cable", CABLE)}
          <h4 className="font-semibold sm:col-span-2">Protection</h4>
          <Field label="Protective device type"><Select {...bind("device")}><option value="">Not verified</option>{DEVICE_TYPES.map((d) => <option key={d} value={d}>{d.replaceAll("_", " ")}</option>)}</Select></Field>{inputs("protection", PROTECTION)}
          <div className="space-y-3 sm:col-span-2"><Field label="Reason or evidence"><Input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. nameplate photo, drawing number" /></Field>
          <ErrorNote error={save.error} />
          <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" disabled={save.isPending || !reason.trim()}>Save changes</Button><Button disabled={save.isPending || !reason.trim()} onClick={() => save.mutate(true)}>Save and mark verified</Button></div></div>
        </form>
      </More>}
      <More title="Add an insulation test">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <Field label="Test date"><Input type="date" required value={t.testDate} onChange={(e) => setT({ ...t, testDate: e.target.value })} /></Field>
          <Field label="Recorded result"><Select value={t.result} onChange={(e) => setT({ ...t, result: e.target.value })}><option>OK</option><option>NOK</option></Select></Field>
          <Field label="Comparison"><Select value={t.op} onChange={(e) => setT({ ...t, op: e.target.value })}><option>&gt;</option><option>=</option><option>&lt;</option></Select></Field>
          <Field label="Value (MΩ)"><Input type="number" min="0" step="any" value={t.value} onChange={(e) => setT({ ...t, value: e.target.value })} /></Field>
          <Field label="Instrument"><Input value={t.instrument} onChange={(e) => setT({ ...t, instrument: e.target.value })} /></Field>
          <Field label="Technician"><Input value={t.technician} onChange={(e) => setT({ ...t, technician: e.target.value })} /></Field>
          <div className="space-y-3 sm:col-span-2"><ErrorNote error={add.error} /><Button type="submit" variant="primary" disabled={add.isPending}>Add test</Button></div>
        </form>
      </More>
    </>
  );
}

export function CircuitDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: c, error, isLoading } = useGet<CircuitFull>(id && `/circuits/${id}`), can = useCan();
  const k = c?.cable, p = c?.protection;
  return (
    <Drawer open={!!id} onClose={onClose} title={c ? <span className="id">{c.feederReference ?? "No feeder reference"}</span> : "Circuit"}>
      {isLoading && <Loading />}<ErrorNote error={error} />
      {c && <>
        <div className="space-y-2"><CircuitRoute c={c} /><div className="flex flex-wrap items-center gap-2"><StatusBadge status={c.verificationStatus} />{c.verificationStatus !== "verified" && <VerifyButton what="this circuit" title={`Verify circuit ${c.feederReference ?? "without a feeder number"}?`} path={`/circuits/${c._id}`} body={{ revision: c.revision }}><p>This confirms what is on record for this circuit: feeder number, direction, destination, voltage, cable and protection.</p><p>The app has no button to undo this.</p></VerifyButton>}{can("records:edit") && <EditButton what="this circuit" onClick={() => openSection("edit-circuit")} />}<SourceTag source={c.sourceRecord} /></div><Flags flags={c.flags} />{c.documentedSupply && <p className="text-sm text-muted">The workbook calls this supply “{c.destinationText}”. {c.supplyBasis === "site_owner" ? `The site owner confirmed that this is ${c.source?.equipmentId}. The files do not say so themselves.` : `The register has the same serial number for ${c.source?.equipmentId} and says it feeds ${c.destination?.equipmentId}.`}</p>}</div>
        <div className="flex flex-wrap gap-2">
          {c.source && <Link className={buttonClass({ size: "sm" })} to={equipmentUrl(c.source.equipmentId)} onClick={onClose}>{c.documentedSupply ? "View supply" : "View source panel"}</Link>}
          {c.destination && <Link className={buttonClass({ size: "sm" })} to={equipmentUrl(c.destination.equipmentId)} onClick={onClose}>View destination</Link>}
        </div>
        <dl><Fact label="Feeder number" value={c.feederReference && <span className="id">{c.feederReference}</span>} prov={c.provenance.feederReference} missing={can("records:edit") ? "Not recorded. Use Edit to add it." : "Not recorded"} /><Fact label="Voltage" value={c.voltage} prov={c.provenance.voltage} />{c.destinationText && loadIsOpen(c) && <Fact label="Load or panel" value={<>{c.destinationText}{wordsBefore(c) && <span className="block text-xs text-muted">Corrected. The workbook says “{wordsBefore(c)}”.</span>}</>} prov={c.provenance.destinationText} />}</dl>
        <section><h3 className="mb-2 font-semibold">Destination location</h3>
          {c.destination?.location ? <p className="text-sm">{c.destination.locationVerified ? "Verified: " : "Not verified. Documented as "}<span className="id">{c.destination.location.code ?? ""}</span> {c.destination.location.description}{c.destination.category === "Machine" && c.destination.description && <span className="mt-1 block">{c.destination.description}</span>}</p> : hasOwnPlace(c) && c.destinationPlace ? <><p className="text-sm">{c.destinationPlace}</p>{c.provenance.destinationPlace?.note && <p className="mt-1 text-xs text-muted">{c.provenance.destinationPlace.note}</p>}</> : <p className="text-sm text-warn-text">Unknown. No location is documented for this destination.{hasOwnPlace(c) && can("records:edit") && " Use Edit to add it."}</p>}</section>
        <section><h3 className="mb-2 font-semibold">Cable</h3>
          {k ? <Facts>
            <Fact label="Type" value={k.cableType} prov={k.provenance.cableType} />
            <Fact label="Conductors" value={cableText(k)} prov={k.provenance.crossSectionMm2} raw />
            <Fact label="Length" value={k.lengthM && `${k.lengthM} m`} prov={k.provenance.lengthM} />
            <Fact label="Installed (as recorded)" value={k.installedRecord} prov={k.provenance.installedRecord} />
            <Fact label="Fire-rated" value={k.fireRated} prov={k.provenance.fireRated} />
            <Fact label="Route" value={k.route} /><Fact label="Termination" value={k.termination} /><Fact label="Installation method" value={k.installationMethod} />
          </Facts> : <Empty>No cable is recorded for this circuit.</Empty>}
          <p className="mt-2 text-xs text-muted">Current-carrying capacity is not shown: it depends on installation conditions that are not documented.</p></section>
        <section><h3 className="mb-2 font-semibold">Protection</h3>
          {p ? <Facts>
            <Fact label="Recorded rating" value={p.ratedCurrentA && `${p.ratedCurrentA} A`} prov={p.provenance.ratedCurrentA} />
            <Fact label="Device type" value={p.deviceType?.replaceAll("_", " ")} prov={p.provenance.deviceType} missing="Not verified" />
            <Fact label="Poles" value={p.poles} prov={p.provenance.poles} /><Fact label="Curve" value={p.curve} />
            <Fact label="Overload setting I>" value={p.overloadSettingA && `${p.overloadSettingA} A`} prov={p.provenance.overloadSettingA} />
            <Fact label="Short-circuit setting I>>" value={p.shortCircuitSettingA && `${p.shortCircuitSettingA} A`} prov={p.provenance.shortCircuitSettingA} />
            <Fact label="Breaking capacity" value={p.breakingCapacityKa && `${p.breakingCapacityKa} kA`} prov={p.provenance.breakingCapacityKa} />
            <Fact label="Manufacturer and model" value={[p.manufacturer, p.model].filter(Boolean).join(" ")} />
            <Fact label="Ground protection" value={p.groundProtection} prov={p.provenance.groundProtection} /><Fact label="Column “Gecontroleerd”" value={p.checkedText} prov={p.provenance.checkedText} />
            {(p.trS || p.tsdS || p.liA || p.iccDownstreamKa) && <><Fact label="Tr" value={p.trS && `${p.trS} s`} prov={p.provenance.trS} /><Fact label="Tsd" value={p.tsdS && `${p.tsdS} s`} prov={p.provenance.tsdS} /><Fact label="Li" value={p.liA && `${p.liA} A`} prov={p.provenance.liA} /><Fact label="Icc downstream" value={p.iccDownstreamKa && `${p.iccDownstreamKa} kA`} prov={p.provenance.iccDownstreamKa} /></>}
          </Facts> : <Empty>No protective device is recorded for this circuit.</Empty>}</section>
        <section id="tests"><h3 className="mb-2 font-semibold">Insulation tests</h3><TestHistory tests={c.tests} /></section>
        {can("technical:approve") && <Review key={c.revision} c={c} />}
        {!c.sourceRecord && <div className="space-y-2 text-sm text-muted"><p>Not in the workbook. Added in the app by {c.provenance.destinationText?.note ?? "a person"}</p><RemoveCircuit c={c} onDone={onClose} /></div>}
        {c.sourceRecord && <More title="Source evidence">
          {c.evidence.map((e) => <div key={e._id} className="mb-4 last:mb-0"><p className="mb-2 break-words text-xs text-muted">{e.workbook} · {e.worksheet} · row {e.row} · version {e.version}</p>
            <table className="w-full text-left text-xs"><thead><tr className="text-muted"><th className="py-1 pr-2 font-medium">Cell</th><th className="py-1 pr-2 font-medium">Column</th><th className="py-1 font-medium">Exact value</th></tr></thead><tbody className="divide-y">{e.cells.map((x) => <tr key={x.cell}><td className="py-1 pr-2 align-top font-mono">{x.cell}</td><td className="py-1 pr-2 align-top text-muted">{x.header ?? "–"}</td><td className="break-words py-1 font-mono whitespace-pre-wrap">{String(x.raw)}{x.mergedRange && <span className="text-muted"> (merged {x.mergedRange})</span>}{x.comment && <span className="block text-muted">Comment: {x.comment}</span>}</td></tr>)}</tbody></table></div>)}
        </More>}
      </>}
    </Drawer>
  );
}
