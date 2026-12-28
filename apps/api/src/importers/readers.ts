import ExcelJS from "exceljs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createHash } from "node:crypto";
import type { FeederField, FeederMapping } from "@utilitytech/shared/types";
import { FEEDER_FIELDS } from "@utilitytech/shared/types";
import { clean } from "./normalize.ts";
import { HttpError } from "../middleware/errors.ts";

export interface SourceCell { cell: string; field: string | null; header: string | null; raw: string | number | boolean | Date | null; mergedRange?: string; comment?: string }
export interface SourceRow { worksheet: string; row: number; cells: SourceCell[] }
export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Refuse archives that expand far beyond what a real workbook needs, before anything is decompressed. */
function assertSaneZip(buf: Buffer) {
  let total = 0, entries = 0;
  for (let i = buf.indexOf("PK\x01\x02", 0, "latin1"); i !== -1 && i + 46 <= buf.length; i = buf.indexOf("PK\x01\x02", i + 4, "latin1")) {
    total += buf.readUInt32LE(i + 24); entries++;
  }
  if (!entries || entries > 2000 || total > 200 * 1024 * 1024) throw new HttpError(422, "workbook_too_large", "This workbook is too large or not a valid .xlsx file");
}

export async function openWorkbook(buf: Buffer) {
  assertSaneZip(buf);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw new HttpError(422, "unreadable_file", "The workbook could not be read"); }
  return wb;
}

/** Header words used on the site, matched per column across the header rows. */
const HEADER_HINTS: Record<FeederField, RegExp> = {
  panel: /^Bordnaam$/i, feeder: /^Vertrek$/i, description: /^Omschrijving$/i, cableType: /Type kabel/i, cableSize: /^Doorsnede/i, cableLength: /^Lengte/i,
  ratedCurrent: /^In \(A\)/i, overload: /^I>\s?\(A\)/i, shortCircuit: /^I>>\s?\(A\)/i, breakingCapacity: /^KV \(kA\)/i, tr: /^Tr \(s\)/i, tsd: /^Tsd/i, li: /^Li \(A\)/i, icc: /^Icc/i,
  loadKw: /^kW$/i, testResult: /^OK\/NOK$/i, testValue: /^Waarde$/i, testDate: /^Datum uitvoering/i, cableInstalled: /^Geïnstalleerd/i, groundProtection: /^Ground protection/i,
  cableCalculation: /^OK\/NOK$/i, checked: /^Gecontroleerd/i, safetyCircuit: /^Veiligheids/i, firedCable: /^Fired cable/i, location: /^Location$/i, panelType: /^Type panel/i,
};

const cellValue = (c: ExcelJS.Cell): SourceCell["raw"] => {
  const v = c.value as any;
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v !== "object") return v;
  if (v.richText) return v.richText.map((r: any) => r.text).join("");
  if ("result" in v) return v.result ?? null;
  if ("text" in v) return typeof v.text === "string" ? v.text : c.text;
  return c.text;
};
const noteText = (c: ExcelJS.Cell) => !c.note ? undefined : typeof c.note === "string" ? c.note : c.note.texts?.map((x) => x.text).join("");

export function detectLayout(ws: ExcelJS.Worksheet) {
  for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
    const labels: Record<string, string[]> = {};
    for (const n of [r - 1, r, r + 1]) if (n > 0) ws.getRow(n).eachCell((c) => {
      if (c.isMerged && c.master !== c) return;
      const s = clean(cellValue(c)); if (s) (labels[c.address.replace(/\d+/g, "")] ??= []).push(s);
    });
    const mapping: FeederMapping = {};
    for (const [col, texts] of Object.entries(labels)) for (const f of Object.keys(FEEDER_FIELDS) as FeederField[]) {
      if (!mapping[f] && !Object.values(mapping).includes(col) && texts.some((x) => HEADER_HINTS[f].test(x))) { mapping[f] = col; break; }
    }
    const onRow = (f: FeederField) => mapping[f] && HEADER_HINTS[f].test(clean(cellValue(ws.getCell(`${mapping[f]}${r}`))) ?? "");
    if (onRow("panel") && onRow("feeder") && onRow("description")) {
      return { mapping, firstDataRow: r + 2, headers: Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, [...new Set(v)].join(" / ")])) };
    }
  }
  return null;
}

export function readFeederRows(ws: ExcelJS.Worksheet, mapping: FeederMapping, firstDataRow: number, headers: Record<string, string>): SourceRow[] {
  const byColumn = new Map(Object.entries(mapping).map(([f, c]) => [c, f]));
  const extents = new Map<string, { first: string; last: string }>();
  ws.eachRow((row) => row.eachCell((c) => {
    if (!c.isMerged) return;
    const e = extents.get(c.master.address);
    if (e) e.last = c.address; else extents.set(c.master.address, { first: c.master.address, last: c.address });
  }));
  const rows: SourceRow[] = [];
  ws.eachRow((row, n) => {
    if (n < firstDataRow) return;
    const cells: SourceCell[] = [];
    row.eachCell((c) => {
      const raw = cellValue(c);
      if (raw === null || raw === "") return;
      const col = c.address.replace(/\d+/g, "");
      const out: SourceCell = { cell: c.address, field: byColumn.get(col) ?? null, header: headers[col] ?? null, raw };
      if (c.isMerged) { const e = extents.get(c.master.address)!; out.mergedRange = `${e.first}:${e.last}`; }
      const note = noteText(c); if (note) out.comment = note;
      cells.push(out);
    });
    if (cells.length) rows.push({ worksheet: ws.name, row: n, cells });
  });
  return rows;
}

export function workbookComments(wb: ExcelJS.Workbook) {
  const out: { worksheet: string; cell: string; text: string }[] = [];
  wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => { const n = noteText(c); if (n && c.master === c) out.push({ worksheet: ws.name, cell: c.address, text: n.trim() }); })));
  return out;
}

/** Reads the "Electrical utilities panel checklist": a drawn table whose columns are found from its own header line. */
export async function readPanelRegister(buf: Buffer): Promise<SourceRow[] | null> {
  const task = getDocument({ data: new Uint8Array(buf), verbosity: 0, useSystemFonts: true });
  const pdf = await task.promise.catch(() => { throw new HttpError(422, "unreadable_file", "The PDF could not be read"); });
  try {
    if (pdf.numPages > 100) throw new HttpError(422, "too_many_pages", "The PDF has too many pages");
    const rows: SourceRow[] = [];
    let building: string | null = null, place: string | null = null, headings: string[] = [], recognised = false;
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const items = ((await page.getTextContent()).items as any[]).filter((i) => i.str?.trim())
        .map((i) => ({ x: i.transform[4] as number, y: i.transform[5] as number, w: i.width as number, font: i.fontName as string, s: i.str as string }));
      const head = items.find((i) => i.s.trim() === "Location code");
      if (!head) { if (recognised) break; continue; }
      recognised = true;
      const bold = head.font;
      const lines: { y: number; items: typeof items }[] = [];
      for (const i of items.filter((i) => i.y < head.y - 12 && i.y > 60).sort((a, b) => b.y - a.y || a.x - b.x)) {
        const last = lines.at(-1);
        if (last && Math.abs(last.y - i.y) < 3) last.items.push(i); else lines.push({ y: i.y, items: [i] });
      }
      // Left edges of the body columns, derived from the header centre positions of this layout.
      const edges = [0, 155, 408, 502, 590, 640, 695];
      const names = ["panel", "description", "type", "locationCode", "installed", "permanentConnection", "switchedOn"];
      let previousY = Infinity, current: SourceRow | null = null, rowOnPage = 0;
      for (const line of lines) {
        line.items.sort((a, b) => a.x - b.x);
        if (line.items[0]!.font === bold) { headings.push(line.items.map((i) => i.s).join("").replace(/\s+/g, " ").trim()); current = null; continue; }
        if (headings.length) { if (headings.length > 1) building = headings.at(-2)!; place = headings.at(-1)!; headings = []; }
        const values = names.map((_, k) => clean(line.items.filter((i) => i.x >= edges[k]! && i.x < (edges[k + 1] ?? Infinity)).map((i) => i.s).join(" ")));
        // Some rows are as tight as a wrapped line. A new row then shows itself by starting a new, capitalised type.
        const startsRow = !!values[0] && (previousY - line.y >= 12.5 || /^[A-Z]/.test(values[2] ?? ""));
        if (current && !startsRow) {
          values.forEach((v, k) => { if (!v) return; const c = current!.cells.find((c) => c.field === names[k]); if (c) c.raw = `${c.raw} ${v}`; else current!.cells.push({ cell: `p${p}:${rowOnPage}:${names[k]}`, field: names[k]!, header: names[k]!, raw: v }); });
        } else if (values[0]) {
          rowOnPage++;
          current = { worksheet: `page ${p}`, row: rowOnPage, cells: [] };
          [...values, building, place].forEach((v, k) => { const f = [...names, "building", "place"][k]!; if (v) current!.cells.push({ cell: `p${p}:${rowOnPage}:${f}`, field: f, header: f, raw: v }); });
          rows.push(current);
        }
        previousY = line.y;
      }
    }
    return recognised ? rows : null;
  } finally { await task.destroy(); }
}
