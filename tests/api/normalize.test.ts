import { describe, expect, it } from "vitest";
import { categoryFromId, classifyDescription, looseKey, SUPPLY_SOURCE, parseCable, parseInsulation, parseLocationCode, placeOf, parseProtection, positive, transformerNote, supplyMark, ratingsOf } from "../../apps/api/src/importers/normalize.ts";

describe("interpretation never invents facts", () => {
  it("reads the row 3155 cable and keeps PE separate", () => {
    expect(parseCable("XGB", "4c35 mm² XGB rm Green / PE 10mm²").value).toMatchObject({ conductorCount: 4, crossSectionMm2: 35, peMm2: 10 });
  });
  it("leaves complex and placeholder cable notation uninterpreted", () => {
    for (const s of ["2x3x1c185/1x1c185/1x1c185", "4x(4x95)/PE1x240", "4x970 /PE1x35"]) expect(parseCable("XGB", s)).toMatchObject({ value: { conductorCount: null, crossSectionMm2: null }, flags: ["complex_cable_notation"] });
    for (const s of ["//", "0//", "00/00000/", "-"]) expect(parseCable(null, s).flags).toEqual(["cable_placeholder"]);
  });
  it("reads protection only where the text is unambiguous", () => {
    expect(parseProtection(80, null, null).value).toMatchObject({ ratedCurrentA: 80, deviceType: null, poles: null });
    expect(parseProtection("16/2p", "C", null).value).toMatchObject({ ratedCurrentA: 16, poles: 2, curve: "C", deviceType: null });
    expect(parseProtection(16, "C 2x16\n MCB", null).value).toMatchObject({ deviceType: "MCB", poles: 2, curve: "C" });
    expect(parseProtection("4X1000A 85kV ABC", null, null)).toMatchObject({ value: { ratedCurrentA: null }, flags: ["complex_protection_notation"] });
    expect(parseProtection("35-50", null, null)).toMatchObject({ value: { ratedCurrentA: null }, flags: ["adjustable_range"] });
  });
  it("treats zero as unknown, not as a value", () => { expect(positive(0)).toBeNull(); expect(positive("0")).toBeNull(); });
  it.each(["\u2126", "\u03a9"])("reads insulation values with either omega character (%s)", (omega) => {
    expect(parseInsulation("OK", `> 142 M${omega}`, new Date("2026-09-01"))!).toMatchObject({ value: { resistanceMOhm: 142, resistanceOperator: ">", recordedResult: "OK" }, flags: [] });
  });
  it("flags ambiguous, mis-united and corrupted test values", () => {
    expect(parseInsulation("OK (1,218 Mohm)", null, null)!).toMatchObject({ value: { resistanceMOhm: null }, flags: ["ambiguous_decimal", "missing_test_date"] });
    expect(parseInsulation("OK (885 Ohm)", null, null)!.flags).toContain("unexpected_unit");
    expect(parseInsulation("OK", new Date(), "03/09/206")!).toMatchObject({ value: { testDate: null, resistanceMOhm: null }, flags: ["test_value_is_date", "invalid_test_date"] });
    expect(parseInsulation("OK", "> 7,53M\u2126", "20/08/2026")!.value).toMatchObject({ resistanceMOhm: 7.53, testDate: new Date("2026-08-20") });
    expect(parseInsulation(null, null, null)).toBeNull();
  });
  it("does not turn an incomer or coupling into an outgoing feed", () => {
    expect(classifyDescription("Incomer from TR-DP1.2").kind).toBe("incomer");
    expect(classifyDescription("Coupling TR-DP1.3").kind).toBe("coupling");
    for (const s of ["SPARE-17", "leeg", "Leeg"]) expect(classifyDescription(s).kind).toBe("spare");
  });
  it("treats only main transformers, generators, solar panels and UPS outputs as supply, not loads that mention one", () => {
    for (const s of ["TRF 1_2500kVA AF - TR7367", "TRF 2_2500kVA AF - TR7368 Type KT-2500-36-6", "TRF 3_2500kVA AF / Transfo T7369", "TRF 1_3150kVA AF - T7365", "GEN1", "GEN4", "AWH-generator", "Zonnepanelen", "Incomer zonnepanelen", "From Double Converison 400kVA UPS F7", "From Double Converison 300kVA UPS to the Panel", "Double Converison 60kVA UPS OUTPUT"]) expect(s).toMatch(SUPPLY_SOURCE);
    for (const s of ["To Double Converison 300kVA UPS", "Double Converison 60kVA UPS INPUT", "Double Converison 400kVA UPS", "PANEL ROOM UPS SOCKET", "LPG-DP (EXL-DP2 will be fed from this panel)", "Zonnepanelen lighting", "S01 / generator synchronize socket", "F1-GEN-DP", "GENSET SYNC. SYSTEM PANEL", "GEN1 room lighting", "FH-10-1.1 Transformer", "Voeding Transfo T1", "SAFETY PANEL Star transformer", "BOOSTING TRF 3, BOOSTING TRF 4", "BOOSTING TRANSFORMER 1,2 PG09,PG09A LIGHTING"]) expect(s).not.toMatch(SUPPLY_SOURCE);
  });
  it("reads the transformer's serial number and the panel it feeds", () => {
    expect(transformerNote("Transformer 2500 kVA 26/0.4 kV (KT-7367); feeds TR-DP1.1")).toEqual({ serial: "7367", feeds: ["TR-DP1.1"] });
    expect(transformerNote("Transformer 2000 kVA 26/6 kV (KT-7374); feeds Turbo Compressor-1 Panel / UT-COMP 4.6-1")!.feeds).toEqual(["TURBO COMPRESSOR-1 PANEL", "UT-COMP 4.6-1"]);
    expect(transformerNote("Warehouse transformer 2500 kVA 26/0.4 kV")).toBeNull();
    expect(["TRF 1_2500kVA AF - TR7367", "TRF 2_2500kVA AF - TR7368 Type KT-2500-36-6", "TRF 3_2500kVA AF / Transfo T7369", "GEN1", "gen 4", "GEN1 room lighting", "AWH-generator"].map(supplyMark)).toEqual(["7367", "7368", "7369", "GEN1", "GEN4", null, null]);
  });
  it("places a location on the overview without guessing a zone", () => {
    expect(placeOf({ building: null, levelM: -3.7, description: "Level -3.70 | Utility building basement (plan UT_basement, north part)" })).toEqual({ building: "UTB", zone: null, levelM: -3.7, room: null, place: "Utility building basement (plan UT_basement, north part)", roof: false });
    expect(placeOf({ building: "UTB", zone: "Y(1-4)", levelM: 9, description: "Not on plans(23)" })).toMatchObject({ zone: null, place: null });
    expect(placeOf({ building: "BAH", levelM: 0, description: "Level 0.0 | room not known(1)" }).place).toBeNull(); expect(placeOf({ description: "Warehouse" }).building).toBeNull();
  });
  it("decodes the specification's location example and marks what is missing", () => {
    expect(parseLocationCode("UTB-Y(4)-9.0-XX")).toMatchObject({ buildingName: "Utility building", zone: "Y4", levelM: 9, room: null, uncertain: ["Room not specified"] });
    expect(parseLocationCode("UTB-Y(1-4)-9.0-XX")!.uncertain).toContain("Zone is recorded as a range");
    expect(parseLocationCode("F10-A2-1-9.0-FPF")).toMatchObject({ building: "F10", zone: "A2-1", levelM: 9, room: "FPF" }); expect(parseLocationCode("F20-A2-2")).toMatchObject({ zone: "A2-2", levelM: null });
    expect(parseLocationCode("F10-A2-5.5-UPS")).toMatchObject({ zone: "A2", levelM: 5.5, room: "UPS" }); expect(parseLocationCode("BAH-12.0-CPC")).toMatchObject({ zone: null, levelM: 12 }); expect(parseLocationCode("UTB-Y4--3.7")).toMatchObject({ zone: "Y4", levelM: -3.7 }); expect(parseLocationCode("F10-A2-3-9.0")?.zone).not.toBe("A2-3");
    expect(placeOf({ building: "F10", zone: "A2-2", levelM: 0 }).zone).toBe("A2-2");
    expect(parseLocationCode("BAH-17.5")).toMatchObject({ building: "BAH", zone: null, levelM: 17.5 });
    expect(parseLocationCode("AWH-0.0")).toMatchObject({ building: "AWH", zone: null, levelM: 0 });
    expect(parseLocationCode("BRG-B1-9.0")).toMatchObject({ building: "BRG", buildingName: "Bridges between F10 and Utility", zone: "B1", levelM: 9, uncertain: ["Room not specified"] });
    for (const s of ["Warehouse Building", "TRG-?", "", null]) expect(parseLocationCode(s)).toBeNull();
  });
  it("suggests look-alike names", () => { expect(looseKey("BH-DP3")).toBe(looseKey("BH-DP.3")); expect(looseKey("CB-DP1 (CULLET 10)")).toBe(looseKey("CB-DP1")); });
  it("infers panel categories from identifiers", () => { expect(categoryFromId("UT-MDP")).toBe("MDP"); expect(categoryFromId("UT-MCC.1")).toBe("MCC"); expect(categoryFromId("CW-UP1")).toBe("UPS panel"); });
});

describe("details that stand only in a text", () => {
  it("takes the room from the register line when the code has none", () => {
    const place = (description: string, more = {}) => placeOf({ description, ...more }).place;
    expect(place("Level 5.5 | Cold end +5.5, near stairs PF27 / PS33", { building: "F10", zone: "A2", levelM: 5.5 })).toBe("Cold end +5.5, near stairs PF27 / PS33"); expect(place("Level 0.0 | Transformer cell UG07")).toBe("Transformer cell UG07");
    for (const none of ["Level 5.1 | room not known(1)", "Not on plans(23)", "Level 0.0 | room not known", ""]) expect(place(none), none).toBeNull(); expect(place("Level 0.0 | Distribution building", { buildingName: "Distribution building" })).toBeNull();
    expect(placeOf({ description: "Level Roof | Roof of utility building, F20 side (UB-Y3 roof)" })).toMatchObject({ building: "UTB", zone: "Y3", levelM: null, roof: true }); expect(placeOf({ zone: "Y(1-4)", description: "UB-Y3" }).zone).toBeNull();
  });
  it("takes voltage and power from the function text, but not those of other equipment", () => {
    for (const [text, category, voltage, power] of [
      ["Transformer 2500 kVA 26/0.4 kV (KT-7366); feeds TR-DP2.2", "Transformer", "26/0.4 kV", "2500 kVA"], ["Standby diesel generator 2250 kVA", "Generator", null, "2250 kVA"], ["PFC / harmonic filter panel 1500 kVAr (fixed 3x250A + regulated)", "Compensation", null, "1500 kVAr"],
      ["6 kV compensation panel (450 kVAr step + spare step, 7.2 kV contactor + inrush reactor)", "Compensation", "6 kV", null], ["Utility smoke exhaust fan MCC (4x15 kW)", "MCC", null, "4 × 15 kW"], ["Distribution Building MV switchgear (Fluvius in-feed, Schneider GHA 40.5, 30 kV)", "Switchgear", "30 kV", null],
      ["Battery rectifier 380 VAC / 110 VDC 120 A (MV control supply), 2 units drawn", "Other", "380 VAC / 110 VDC", null], ["Utility UPS distribution panel (on 120 kVA UPS)", "UPS panel", null, null], ["Main distribution panel with 1250 kW PV input + 900 kVA UPS - feeds Bottero F1-HP-1..4", "MDP", null, null], [null, "DP", null, null],
    ] as const) expect(ratingsOf(text, category), String(text)).toEqual({ voltage, power });
  });
});
