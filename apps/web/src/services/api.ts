import type { Feeds, FedType, Placement, Provenance, Role } from "@utilitytech/shared/types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) { super(message); }
}
export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET", credentials: "same-origin",
      headers: { "X-Requested-With": "utilitytech", ...(init.body && !form ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? (form ? (init.body as FormData) : JSON.stringify(init.body)) : undefined,
    });
  } catch { throw new ApiError(0, "offline", "UtilityTech cannot be reached. Check your connection."); }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "Something went wrong on the server", data?.error?.details);
  return data as T;
}
export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body });
export const messageOf = (e: unknown) => e instanceof ApiError && e.details?.length ? `${e.message}: ${e.details.map((d) => d.message).join(", ")}` : e instanceof Error ? e.message : "Something went wrong";

export interface User { id: string; name: string; username: string; role: Role }
export interface SiteLocation { _id: string; code: string | null; building: string | null; buildingName: string | null; zone: string | null; levelM: number | null; room: string | null; roomName: string | null; description: string | null; uncertain: string[]; place?: string | null }
export interface SourceRef { _id: string; workbook: string; worksheet: string; row: number; version: number }
export interface Evidence extends SourceRef { cells: { cell: string; field: string | null; header: string | null; raw: unknown; mergedRange?: string; comment?: string }[] }
export type ProvenanceMap = Record<string, Provenance>;
export interface End { _id: string; equipmentId: string; category: string; description?: string | null; location: SiteLocation | null; locationVerified: boolean }
export interface Test { _id: string; testDate: string | null; resistanceMOhm: number | null; resistanceOperator: string | null; recordedResult: string | null; testVoltage: number | null; rawResult: unknown; rawValue: unknown; rawDate: unknown; instrument: string | null; technician: string | null; remarks: string | null; flags: string[]; sourceRecord?: SourceRef | null }
export interface Circuit {
  _id: string; feederReference: string | null; destinationText: string | null; kind: string; fedType: FedType | null; feeds: Feeds; voltage?: string | null; /** Where the load stands, when it is not registered as equipment. */ destinationPlace?: string | null; loadKw: number | null; flags: string[]; revision: number; verificationStatus: string; provenance: ProvenanceMap;
  source: End | null; destination: End | null; latestTest: Test | null; testCount: number; sourceRecord: SourceRef | null; exact?: boolean;
  /** A main transformer, generator, solar panels or UPS output, shown as supply because of the name in the workbook. */
  assumedSupply: boolean;
  /** The transformer or generator is on record. "register": same serial number in both files, and the register names the panel. "site_owner": the site owner confirmed it. */
  documentedSupply: boolean; supplyBasis: "register" | "site_owner" | null;
  /** The panel's own row for its incoming side, such as "Incomer from TR-DP1.2". */
  incomerRow: boolean;
  /** Comes from TR-DPS, the spare transformer's panel, which feeds a panel when its own transformer fails. */
  standby: boolean;
  cable: null | { cableType: string | null; rawSize: string | null; conductorCount: number | null; crossSectionMm2: number | null; peMm2: number | null; includesProtectiveConductor: boolean | null; isBusbar: boolean; lengthM: number | null; route: string | null; termination: string | null; installationMethod: string | null; installedRecord: string | null; fireRated: string | null; flags: string[]; provenance: ProvenanceMap };
  protection: null | { deviceType: string | null; manufacturer: string | null; model: string | null; poles: number | null; curve: string | null; ratedCurrentA: number | null; breakingCapacityKa: number | null; overloadSettingA: number | null; shortCircuitSettingA: number | null; trS: number | null; tsdS: number | null; liA: number | null; iccDownstreamKa: number | null; groundProtection: string | null; checkedText: string | null; flags: string[]; provenance: ProvenanceMap };
}
export interface CircuitFull extends Circuit { tests: Test[]; evidence: Evidence[] }
export interface EquipmentSummary { _id: string; equipmentId: string; name: string | null; description: string | null; category: string; location: SiteLocation | null; locationVerified: boolean; verificationStatus: string; aliases: string[]; flags: string[]; revision: number; exact?: boolean }
export interface EquipmentFull extends EquipmentSummary {
  wall?: Placement | null; position?: number | null; roomId?: string | null; room: { _id: string; name: string; wall: Placement } | null; /** Read from the texts of the documents, where the field itself is empty. */ stated: { voltage: string | null; power: string | null; place: string | null; zone: string | null; roof: boolean; locationNote: string | null }; documentedType: string | null; voltage: string | null; ratedPowerKw: number | null; revision: number; provenance: ProvenanceMap; sources: SourceRef[]; upstream: Circuit[]; outgoingCount: number; openFaults: number; openMaintenance: number;
  checklist: { installed: string | null; permanentConnection: string | null; switchedOn: string | null } | null; possibleDuplicates: { _id: string; equipmentId: string; description: string | null }[];
  locationReports: { _id: string; note: string; byName: string; at: string; status: string }[];
}
export interface Page<T> { items: T[]; total: number; page: number; limit: number }
export interface Doc { _id: string; title: string; type: string; drawingNumber: string | null; revision: string | null; originalName: string; mime: string; size: number; uploadedByName: string; createdAt: string; approvalStatus: "pending" | "approved" | "rejected"; reviewedByName: string | null }
