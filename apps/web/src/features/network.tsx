import { useCallback, useMemo, useRef, useState } from "react";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { useNavigate, useSearchParams } from "react-router";
import type { Circuit, EquipmentSummary, Page } from "@/services/api.ts";
import { useGet } from "@/hooks/index.ts";
import { Button, Card, CardTitle, cn, Empty, ErrorNote, Field, Input, Loading, Notice, PageTitle, Pager, Select } from "@/components/ui.tsx";
import { AddCircuit, CircuitLine, equipmentUrl } from "@/components/records.tsx";
import { num } from "@/services/format.ts";
import { CircuitDrawer } from "./circuit-drawer.tsx";

/** `loads`: circuits whose other end is not registered as equipment. Upstream these are assumed supplies. */
interface Graph { root: { _id: string; equipmentId: string; category: string }; truncated: boolean; equipment: (EquipmentSummary & { level: number })[]; circuits: Circuit[]; loads: Circuit[]; outgoingCount: number }
interface Feeder { id: string; text: string; label: string }
type PanelNode = Node<{ label: string; category: string; focus: boolean; load: boolean; end: boolean; supply: boolean; note: string | null; narrow: boolean; stacked: boolean; feeders: Feeder[]; open: (id: string) => void }, "panel">;

const WIDTH = 264, LINE = 24, INDENT = 28;
const TEXT = Math.floor((WIDTH - 28) / 7.3);
/** The voltage stands beside the feeder number, or below it when the box is too narrow for both. */
const withVoltage = (text: string, v?: string | null) => v ? `${text}${text.length + v.length + 3 > TEXT ? "\n" : " · "}${v}` : text;
const linesOf = (f: Feeder[]) => f.reduce((n, x) => n + x.text.split("\n").length, 0);
/** Name and feeder share a line when both fit; identifiers are never cut off. */
const fits = (name: string, f: Feeder[]) => f.length === 0 || (f.length === 1 && linesOf(f) === 1 && name.length * 8.5 + f[0]!.text.length * 7.3 + 48 <= WIDTH);
const ROW = Math.floor((WIDTH - 28) / 8.4);
const nameLines = (name: string) => {
  let lines = 1, used = 0;
  for (const w of name.split(/\s+/)) { if (used && used + 1 + w.length > ROW) { lines++; used = 0; } used += (used ? 1 : 0) + w.length; while (used > ROW) { lines++; used -= ROW; } }
  return lines;
};
const heightOf = (name: string, f: Feeder[], note?: string | null) => 14 + LINE * (nameLines(name) + (note || !fits(name, f) ? linesOf(f) : 0) + (note ? 1 : 0));

const Panel = ({ data: d }: NodeProps<PanelNode>) => (
  <div style={{ width: WIDTH, minHeight: heightOf(d.label, d.feeders, d.note) }} className={cn("flex rounded-md border-2 bg-card px-3 py-1 text-left", d.stacked ? "flex-col justify-center" : "items-center justify-between gap-2", d.focus ? "border-accent bg-raised" : "border-line", d.load && "border-dashed bg-bg", d.end && "border-ok-text")}>
    {!d.supply && <Handle type="target" position={Position.Left} className="!bg-muted" />}
    <button type="button" title={d.load ? "Not registered as equipment" : d.category} className={cn("id text-left text-sm leading-6 [overflow-wrap:anywhere] hover:text-accent", d.load && "font-normal", d.end && "text-ok-text")}>{d.label}</button>
    {d.feeders.map((f) => <button key={f.id} type="button" aria-label={f.label} onClick={(e) => { e.stopPropagation(); d.open(f.id); }} className="w-fit whitespace-pre text-left font-mono text-xs leading-6 text-accent hover:underline">{f.text}</button>)}
    {d.note && <span className={cn("text-xs leading-6", d.load ? "text-warn-text" : "text-muted")}>{d.note}</span>}
    {(!d.load || d.supply) && <Handle type="source" position={d.narrow ? Position.Bottom : Position.Right} style={d.narrow ? { left: INDENT / 2 } : undefined} className="!bg-muted" />}
  </div>
);
const nodeTypes = { panel: Panel };

/**
 * One row per panel, then one per outgoing circuit that feeds something not registered as equipment. Wide screens: a column per level, suppliers left and fed panels right.
 * Narrow screens: an indented list, suppliers above and fed panels below.
 */
function layout(up: Graph | undefined, down: Graph | undefined, narrow: boolean, open: (id: string) => void) {
  const g = up ?? down; if (!g) return { nodes: [], edges: [], width: 0, height: 0, unknown: false };
  const known = new Map<string, { name: string; category: string; at: number; load?: number; end?: boolean; note?: string | null }>([[g.root._id, { name: g.root.equipmentId, category: g.root.category, at: 0 }]]);
  for (const [graph, sign] of [[up, -1], [down, 1]] as const) for (const e of graph?.equipment ?? []) if (!known.has(e._id)) known.set(e._id, { name: e.equipmentId, category: e.category, at: sign * e.level, end: e.category === "Machine" });
  // Such a circuit has no equipment record behind it, so its own id and its text from the workbook stand in for one.
  const loads = (down?.loads ?? []).map((c, i): Circuit => { const text = c.destinationText ?? "No destination recorded"; known.set(c._id, { name: text, category: "", at: 1, load: i + 1, end: c.feeds === "load" }); return { ...c, destination: { ...c.source!, _id: c._id, equipmentId: text, location: null } }; });
  const supplies = (up?.loads ?? []).map((c, i): Circuit => { const text = c.destinationText ?? "Unknown"; known.set(c._id, { name: text, category: "", at: -1, load: i + 1, note: c.verificationStatus === "verified" ? null : "Supply not verified" }); return { ...c, source: { ...c.source!, _id: c._id, equipmentId: text, location: null }, destination: c.source }; });
  const circuits = [...new Map([...(up?.circuits ?? []), ...(down?.circuits ?? []), ...loads, ...supplies].map((c) => [c._id, c])).values()].filter((c) => c.source && c.destination && known.has(c.source._id) && known.has(c.destination._id));

  for (const c of circuits) if (c.standby) known.get(c.source!._id)!.note = "Standby supply";

  // A feeder is written on the panel further from the selected one, where each panel usually has just one.
  const feeders = new Map<string, Feeder[]>(), partners = new Map<string, Set<string>>(), next = new Map<string, Set<string>>();
  const outer = (c: Circuit) => { const s = c.source!, d = c.destination!; return Math.abs(known.get(s._id)!.at) > Math.abs(known.get(d._id)!.at) ? [s, d] as const : [d, s] as const; };
  // The workbook can record a circuit each way between two panels, such as main panels and the synchronization panel.
  const directions = new Set(circuits.map((c) => `${c.source!._id}>${c.destination!._id}`)), mutual = (c: Circuit) => directions.has(`${c.destination!._id}>${c.source!._id}`);
  for (const c of circuits) { const [far, near] = outer(c); if (!partners.has(far._id)) partners.set(far._id, new Set()); partners.get(far._id)!.add(near._id); }
  for (const c of circuits) {
    const [far, near] = outer(c), text = `${mutual(c) ? (far === c.source ? "→ " : "← ") : ""}${c.feederReference ?? "no reference"}`, several = partners.get(far._id)!.size > 1;
    feeders.set(far._id, [...(feeders.get(far._id) ?? []), { id: c._id, text: withVoltage(several ? `${text} (${near.equipmentId})` : text, c.voltage), label: `Open circuit ${c.feederReference ?? "without reference"} from ${c.source!.equipmentId} to ${c.destination!.equipmentId}${c.voltage ? `, ${c.voltage}` : ""}` }]);
    if (!next.has(near._id)) next.set(near._id, new Set()); next.get(near._id)!.add(far._id);
  }

  // Walking outward keeps the panels fed by one panel together, so lines do not cross.
  const seen = new Set([g.root._id]), byName = (a: string, b: string) => (known.get(a)!.load ?? 0) - (known.get(b)!.load ?? 0) || known.get(a)!.name.localeCompare(known.get(b)!.name, undefined, { numeric: true });
  const walk = (id: string, sign: number): string[] => [...(next.get(id) ?? [])].filter((n) => Math.sign(known.get(n)!.at) === sign && Math.abs(known.get(n)!.at) === Math.abs(known.get(id)!.at) + 1).sort(byName).flatMap((n) => { if (seen.has(n)) return []; seen.add(n); const rest = walk(n, sign); return sign < 0 ? [...rest, n] : [n, ...rest]; });
  const order = [...walk(g.root._id, -1), g.root._id, ...walk(g.root._id, 1)];

  const GAP = 8, COL = WIDTH + 88, first = Math.min(...order.map((n) => known.get(n)!.at)), size = (n: string) => heightOf(known.get(n)!.name, feeders.get(n) ?? [], known.get(n)!.note) + GAP;
  const position = new Map<string, { x: number; y: number }>(), columns = new Map<number, string[]>();
  for (const n of order) { const c = narrow ? 0 : known.get(n)!.at; columns.set(c, [...(columns.get(c) ?? []), n]); }
  const total = (ids: string[]) => ids.reduce((a, n) => a + size(n), 0);
  for (const ids of columns.values()) { let y = narrow ? 0 : -total(ids) / 2; for (const n of ids) { position.set(n, { x: narrow ? (known.get(n)!.at - first) * INDENT : known.get(n)!.at * COL, y }); y += size(n); } }

  const nodes = order.map((n): PanelNode => { const k = known.get(n)!, f = feeders.get(n) ?? []; return { id: n, type: "panel", position: position.get(n)!, data: { label: k.name, category: k.category, focus: n === g.root._id, load: !!k.load, end: !!k.end, supply: !!k.load && k.at < 0, note: k.note ?? null, narrow, stacked: !!k.note || !fits(k.name, f), feeders: f, open } }; });
  // Each supplying panel gets its own vertical line, so branches of different panels stay apart.
  const lane = new Map<number, string[]>();
  for (const c of circuits) { const at = known.get(c.source!._id)!.at, l = lane.get(at) ?? []; if (!l.includes(c.source!._id)) lane.set(at, [...l, c.source!._id]); }
  // Lines always run outward from supplier side to fed side; the arrowheads carry the direction. A pair that feeds each other shares one line.
  const level = (e: Circuit["source"]) => known.get(e!._id)!.at, backward = (c: Circuit) => level(c.source) > level(c.destination);
  const edges = circuits.filter((c) => position.has(c.source!._id) && position.has(c.destination!._id) && !(backward(c) && mutual(c))).map((c): Edge => {
    const l = lane.get(level(c.source))!, back = backward(c), arrow = { type: MarkerType.ArrowClosed };
    return { id: c._id, source: (back ? c.destination : c.source)!._id, target: (back ? c.source : c.destination)!._id, type: "smoothstep", ...(c.standby ? { style: { strokeDasharray: "6 4" } } : {}), ...(back ? {} : { markerEnd: arrow }), ...(back || mutual(c) ? { markerStart: arrow } : {}), interactionWidth: 20, focusable: false, ...(narrow ? {} : { pathOptions: { stepPosition: (l.indexOf(c.source!._id) + 1) / (l.length + 1) } }) };
  });
  const xs = [...position.values()].map((q) => q.x);
  return { nodes, edges, width: Math.max(...xs) - Math.min(...xs) + WIDTH, height: Math.max(...[...columns.values()].map(total)), unknown: circuits.some((c) => !c.voltage) };
}

const MAX_HEIGHT = 1800, MAX_PHONE = 2600, READABLE = 0.7;
export function Network({ id, onEquipment, onCircuit }: { id: string; onEquipment: (label: string) => void; onCircuit: (id: string) => void }) {
  const [depth, setDepth] = useState("1"), [box, setBox] = useState(0), [zoomed, setZoomed] = useState(false), ref = encodeURIComponent(id);
  const up = useGet<Graph>(`/equipment/${ref}/upstream?depth=${depth}`), down = useGet<Graph>(`/equipment/${ref}/downstream?depth=${depth}`);
  const open = useRef(onCircuit); open.current = onCircuit;
  const measure = useCallback((el: HTMLDivElement | null) => { if (!el) return; const o = new ResizeObserver(() => setBox(Math.round(el.clientWidth))); o.observe(el); return () => o.disconnect(); }, []);
  const narrow = box > 0 && box < 600;
  const { nodes, edges, width, height, unknown } = useMemo(() => layout(up.data, down.data, narrow, (c) => open.current(c)), [up.data, down.data, narrow]);
  const error = up.error ?? down.error;
  if (error) return <ErrorNote error={error} />;
  if (!up.data || !down.data) return <Loading />;
  const hidden = down.data.outgoingCount - down.data.loads.length - down.data.circuits.filter((c) => c.source?._id === down.data!.root._id).length;
  // The drawing is as tall as its rows, so it scrolls with the page. Only very large networks need panning from the start.
  const PAD = 12, scale = Math.min(1, (box - 2 * PAD) / width), full = height * scale + 2 * PAD, tall = full > (narrow ? MAX_PHONE : MAX_HEIGHT), small = scale < READABLE, partial = tall || small;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted">Documented design connections, not live switching state.</p>
        <label className="flex items-center gap-2 text-sm">Levels<Select className="w-20" value={depth} onChange={(e) => setDepth(e.target.value)}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</Select></label></div>
      {(up.data.truncated || down.data.truncated) && <Notice>Only the first 400 connections are drawn. Choose fewer levels.</Notice>}
      {edges.length === 0 ? <Empty>No supply or outgoing load is documented for {id}.</Empty> : (
        <div ref={measure} className="overflow-hidden rounded-md border" style={{ height: partial ? (narrow ? 420 : 700) : Math.max(160, full) }} data-testid="network">
          {/* A new height means new rows, so the drawing starts again and fits them all. */}
          {box > 0 && <ReactFlow<PanelNode, Edge> key={`${id}-${depth}-${box}-${height}`} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1, padding: `${PAD}px`, ...(partial ? { nodes: [{ id: up.data.root._id }], minZoom: narrow ? READABLE : 0.8, maxZoom: narrow ? READABLE : 0.8 } : {}) }} minZoom={0.1} nodesDraggable={false} nodesConnectable={false} nodesFocusable={false}
            zoomOnScroll={false} preventScrolling={false} panOnDrag={!narrow || partial || zoomed} onMoveEnd={(_, v) => setZoomed(Math.abs(v.zoom - scale) > 0.03)}
            onNodeClick={(_, n) => n.data.load ? onCircuit(n.id) : onEquipment(n.data.label)} onEdgeClick={(_, e) => onCircuit(e.id)}><Background gap={24} />{(!narrow || partial) && <Controls showInteractive={false} position="bottom-center" orientation="horizontal" />}</ReactFlow>}
        </div>)}
      {edges.length > 0 && <p className="text-xs text-muted">Select a panel to move to it, or its feeder number to open that circuit.{unknown && " The voltage is shown where it is on record."}{partial && " Drag to see the rest."}{down.data.loads.length + up.data.loads.length > 0 && " Dashed boxes are not registered as equipment."}{down.data.loads.some((c) => c.feeds === "load") && " Green boxes are end loads, such as fans, motors and lighting. The colour does not mean that they are switched on."}{down.data.loads.some((c) => c.feeds !== "load") && " Dashed boxes that are not green are panels, transformers or busbars."}{up.data.loads.some((c) => c.verificationStatus !== "verified") && " Boxes marked “Supply not verified” are placed on the supply side because of their name in the workbook."}{[...up.data.circuits, ...down.data.circuits].some((c) => c.documentedSupply && c.verificationStatus !== "verified") && " Transformers and generators are linked to their panels by the register and serial number, or by the site owner. Not verified on site."}{edges.some((e) => e.markerStart && e.markerEnd) && " A line with two arrowheads means the workbook records a circuit each way: → leaves that panel, ← arrives at it."}{edges.some((e) => e.style?.strokeDasharray) && " Dashed lines come from the spare transformer, which feeds a panel when its own transformer fails."}{hidden > 0 && ` ${num(hidden)} outgoing ${hidden === 1 ? "row is" : "rows are"} not drawn, such as spares and rows without a destination. The list of outgoing circuits has them all.`}</p>}
    </div>
  );
}

/** Every outgoing row of a panel, including spares and rows the map leaves out. */
export function OutgoingCircuits({ id, onCircuit }: { id: string; onCircuit: (id: string) => void }) {
  const [page, setPage] = useState(1), [q, setQ] = useState(""), url = (p: number, text: string) => `/equipment/${encodeURIComponent(id)}/circuits?limit=25&page=${p}&q=${encodeURIComponent(text)}`;
  const all = useGet<Page<Circuit>>(url(1, "")), { data, error } = useGet<Page<Circuit>>(url(page, q)), total = all.data?.total;
  return (
    <Card data-testid="outgoing"><CardTitle action={<AddCircuit panel={id} />}>Outgoing circuits{total === undefined ? "" : ` (${num(total)})`}</CardTitle>
      {!!total && <Input type="search" aria-label="Filter outgoing circuits" placeholder="Filter by feeder or destination" value={q} onChange={(ev) => { setQ(ev.target.value); setPage(1); }} />}
      <ErrorNote error={error} />{data ? (data.items.length ? <><ul className="divide-y">{data.items.map((c) => <CircuitLine key={c._id} c={c} end="to" onOpen={onCircuit} />)}</ul><Pager {...data} onPage={setPage} /></> : <div className="mt-3"><Empty>{q ? "No circuit matches this filter." : "No outgoing circuits are recorded."}</Empty></div>) : !error && <Loading />}</Card>
  );
}

export function NetworkPage() {
  const [params, setParams] = useSearchParams(), root = params.get("root") ?? "UT-MDP", [text, setText] = useState(root), [circuit, setCircuit] = useState<string | null>(null), go = useNavigate();
  const move = (label: string) => { setText(label); setParams({ root: label }); };
  return (
    <div className="space-y-4"><PageTitle sub="Follow supply from panel to panel using the feeder records.">Explore network</PageTitle>
      <Card className="space-y-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) move(text.trim()); }}><div className="min-w-0 flex-1 basis-48"><Field label="Start from equipment"><Input value={text} onChange={(e) => setText(e.target.value)} className="font-mono" /></Field></div><Button type="submit" variant="primary">Show</Button><Button onClick={() => go(equipmentUrl(root))}>Open record</Button></form>
        <Network id={root} onEquipment={move} onCircuit={setCircuit} />
      </Card><OutgoingCircuits key={root} id={root} onCircuit={setCircuit} /><CircuitDrawer id={circuit} onClose={() => setCircuit(null)} /></div>
  );
}
