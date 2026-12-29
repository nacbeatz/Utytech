import { importFile, start } from "../api/harness.ts";
import { BASE_ROWS, registerPdf, workbook } from "../api/fixtures.ts";
/** Throwaway copy for browser tests, delivered as it is online (one service, files in the database): in-memory database, synthetic files, one account per role. */
const ctx = await start("http://127.0.0.1:5181", { FILE_STORE: "database", WEB_DIR: process.env.WEB_DIR! });
for (const [buf, name] of [[registerPdf(), "UT-E Panels.pdf"], [await workbook({ ...BASE_ROWS, 20: { A: "TR-DP9.9", B: "+20.BA001", C: "TRF 3_2500kVA AF / Transfo T7369", G: 5000 }, 21: { A: "TR-DP9.9", B: "B01", C: "Heater" }, 22: { A: "TR-DP9.7", B: "+11.BA001", C: "SYNC-9" }, 23: { A: "SYNC-9", B: "01.BA001", C: "TR-DP9.7" }, 24: { A: "SYNC-9", B: "02.BA001", C: "Load bank" }, 25: { A: "SYNC-9", B: "07.BA001", C: "GEN1" }, 26: { A: "TR-DP9.6", B: "+15.BA001", C: "Spare Inlet TR-DPS" }, 27: { A: "TR-DPS", B: "08.BA001", C: "TR-DP9.6" }, 28: { A: "TR-DP9.5", B: "+20.BA001", C: "TRF 1_2500kVA AF - T7395", G: 5000 }, 29: { A: "TR-DP9.5", B: "B01", C: "Pump" }, 30: { A: "TR-DP9.4", B: "B320" }, 31: { A: "TR-DP9.4", B: "B1280" }, 32: { A: "TR-DP9.4", B: "W320", C: "Load bank" }, 33: { A: "TR-DP9.4", B: "W1280", C: "Load bank" } }), "Lijst vertrekken.xlsx"]] as const) {
  const job = await importFile(ctx, buf, name);
  await ctx.as("administrator").post(`/imports/${job._id}/commit`).expect(200);
}
await ctx.as("engineer").post("/equipment").send({ equipmentId: "TR 9.5", category: "Transformer", description: "Transformer 2500 kVA 26/0.4 kV (KT-7395); feeds TR-DP9.5" }).expect(201);
ctx.app.listen(5181, "127.0.0.1");
process.on("SIGTERM", () => void ctx.stop().then(() => process.exit(0)));
