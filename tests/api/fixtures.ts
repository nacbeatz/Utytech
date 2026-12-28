import ExcelJS from "exceljs";

type Row = Partial<Record<"A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "J" | "P" | "Q" | "R" | "V", string | number | Date>>;
/** Specification row 3155, copied from the acceptance fixture (OHM SIGN U+2126 as in the real workbook). */
export const ROW_3155: Row = { A: "UT-MDP", B: "03.LA001", C: "UT-DPG.3", D: "XGB", E: "4c35 mm² XGB rm Green / PE 10mm²", G: 80, P: "OK", Q: "> 142 M\u2126", R: new Date("2026-09-01") };

export const BASE_ROWS: Record<number, Row> = {
  5: { A: "TR-DP1.1", B: "+19BA.001", C: "UT-MDP", D: "Busbar", E: "KXA51 5000A", F: 15, G: 5000, J: 100 },
  6: { A: "TR-DP1.1", C: "Coupling TR-DP1.3" },
  7: { A: "F1-MDP-8", B: "Q1", C: "Incomer from TR-DP1.1" },
  8: { A: "BH-MDP", B: "B03 / 03.LA001", C: "BH-DP3", E: "4c25" },
  9: { A: "BH-DP.3", B: "F1", C: "Spare", E: "3c2.5", F: 0, G: 16, H: "C 2x16\n MCB" },
  10: { A: "UT-DPG.3", B: "F1", C: "Pump room lighting", E: "3G2.5", G: "16/2p", H: "C", P: "OK", Q: new Date("2026-04-29"), R: "03/09/206" },
  11: { A: "UT-DPG.3", B: "F2", C: "Socket outlets", E: "1x1x3c2.5/1x1c", G: "35-50", P: "OK (1,218 Mohm)" },
  12: { A: "UT-DPG.3", B: "F3", C: "Heater", P: "OK (885 Ohm)", R: new Date("2026-09-02") },
  13: { A: "UT-DPG.3" },
  3155: ROW_3155,
};

export async function workbook(rows: Record<number, Row> = BASE_ROWS): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Electrical Panels");
  const h3 = { A: "Bordnaam", B: "Vertrek", C: "Omschrijving", D: "Leiding", G: "Beveiliging", P: "Isolatiemeting" };
  const h4 = { D: "Type kabel", E: "Doorsnede mm²", F: "Lengte (m)", G: "In (A)", H: "I>(A)", I: "I>>(A)", J: "KV (kA)", P: "OK/NOK", Q: "Waarde", R: "Datum uitvoering", U: "OK/NOK" };
  ws.getCell("V2").value = "Gecontroleerd";
  for (const [c, v] of Object.entries(h3)) ws.getCell(`${c}3`).value = v;
  for (const [c, v] of Object.entries(h4)) ws.getCell(`${c}4`).value = v;
  for (const [n, r] of Object.entries(rows)) for (const [c, v] of Object.entries(r)) ws.getCell(`${c}${n}`).value = v as any;
  ws.getCell("P3155").note = "Checked by technician";
  if (rows[10]) { ws.getCell("V10").value = "2x25A 30mA"; ws.mergeCells("V10:V11"); }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Minimal hand-written PDF with the register's column positions; bold font = headings, tight rows included. */
export function registerPdf(): Buffer {
  const X = [40.9, 162.2, 415.9, 509.6, 616, 666, 718];
  const lines: [number, number, number, string][] = [];
  const bold = (x: number, y: number, s: string) => lines.push([1, x, y, s]);
  const row = (y: number, ...v: string[]) => v.forEach((s, i) => s && lines.push([2, X[i]!, y, s]));
  ([[89, "Panel"], [265, "Description"], [451, "Type"], [525, "Location code"], [602, "Installed"]] as [number, string][]).forEach(([x, s]) => bold(x, 1041, s));
  bold(40, 1015, "Utility building"); bold(40, 1000, "Level 0.0 | Fire Supression System Room");
  row(985, "UT-DPG.3", "Utility general distribution panel G.3", "Distribution panel", "UTB-Y3-0.0-FSS");
  bold(40, 965, "Level 5.5 | Low voltage room");
  row(950, "TR-DP1.1", "Main LV distribution panel 400/230 V - couples to TR-", "LV main panel (TR-DP)", "UTB-Y1-5.5-LVR", "X", "X", "X");
  row(939.6, "", "DPS / neighbours");
  row(929.2, "UT-MDP", "Utility building main distribution panel", "Distribution panel", "UTB-Y1-5.5-LVR", "x", "x", "x");
  bold(40, 905, "LOCATION NOT KNOWN"); bold(40, 890, "room not known");
  row(875, "IN-UP", "IN UPS panel \\(6 kW\\)", "UPS panel");
  const stream = lines.map(([f, x, y, s]) => `BT /F${f} 8 Tf ${x} ${y} Td (${s}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 804 1137] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n"; const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 7\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
