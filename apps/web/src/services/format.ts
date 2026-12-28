import type { Circuit, Test } from "./api.ts";

/** Site convention dd/mm/yyyy. Dates are stored as UTC midnight, so they are read back in UTC. */
export const date = (s: string | null | undefined) => s ? new Date(s).toLocaleDateString("en-GB", { timeZone: "UTC" }) : null;
export const dateTime = (s: string) => new Date(s).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" });
export const num = (n: number) => n.toLocaleString("en-GB");
export const pages = (total: number, limit: number) => Math.max(1, Math.ceil(total / limit));

export const cableText = (c: Circuit["cable"]) => {
  if (!c) return null;
  if (c.conductorCount && c.crossSectionMm2) return `${c.conductorCount} × ${c.crossSectionMm2} mm²${c.peMm2 ? ` + ${c.peMm2} mm² PE` : c.includesProtectiveConductor ? " (incl. PE)" : ""}`;
  return null;
};
export const testValue = (t: Test) => t.resistanceMOhm === null ? null : `${t.resistanceOperator === "=" ? "" : t.resistanceOperator ?? ""}${t.resistanceMOhm} MΩ`;
export const rowRef = (s: { worksheet: string; row: number } | null | undefined) => s ? `${/^page/.test(s.worksheet) ? `${s.worksheet}, ` : ""}row ${s.row}` : null;

export const FLAGS: Record<string, string> = {
  ambiguous_decimal: "The comma can mean a decimal or thousands", unexpected_unit: "Unit written as Ohm, not MOhm", unparsed_test_value: "Test value could not be read with certainty", test_value_is_date: "Spreadsheet stored a date in the value cell",
  invalid_test_date: "Test date is not a valid date", missing_test_date: "No test date recorded", zero_test_value: "Recorded value is zero", unparsed_test_result: "Result text not recognised", complex_cable_notation: "Cable notation needs review",
  cable_placeholder: "Cable cell holds only a placeholder", implausible_cross_section: "Cross-section looks implausible", adjustable_range: "Rating is an adjustable range", complex_protection_notation: "Protection notation needs review",
  unreviewed_protection_text: "Protection text needs review", rating_mismatch: "Two ratings on this row disagree", no_feeder_reference: "No feeder reference recorded", repeated_feeder_reference: "Feeder reference occurs more than once on this panel",
  no_destination_recorded: "No destination recorded", incoming_supply_row: "Row describes an incoming supply", bus_coupling: "Row describes a bus coupling", marked_cancelled: "Marked as cancelled in the source",
  undecoded_location_code: "Location code does not follow the convention", incomplete_location_code: "Location code is incomplete", unknown_location: "Location unknown", location_is_a_guess: "Source marks this location as “possible”",
  duplicate_name: "Name occurs more than once in the source", panel_name_only: "Row holds only a panel name", no_panel_recorded: "No panel recorded",
};
export const flagText = (f: string) => FLAGS[f] ?? f.replaceAll("_", " ");
