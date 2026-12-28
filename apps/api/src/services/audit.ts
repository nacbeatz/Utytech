import type { ClientSession } from "mongoose";
import { AuditLog } from "../models/index.ts";
import { logger } from "./logger.ts";

export interface Actor { id: string; name: string; ip?: string | null }
interface Entry { action: string; entity?: string; entityId?: unknown; reason?: string | null; changes?: object | null }
/** With a session the audit entry is part of the transaction; without one a failure is logged, never thrown. */
export async function audit(actor: Actor | null, e: Entry, session?: ClientSession) {
  const doc = { userId: actor?.id ?? null, userName: actor?.name ?? null, ip: actor?.ip ?? null, action: e.action, entity: e.entity ?? null, entityId: e.entityId ? String(e.entityId) : null, reason: e.reason ?? null, changes: e.changes ?? null };
  if (session) { await AuditLog.create([doc], { session }); return; }
  try { await AuditLog.create(doc); } catch (err) { logger.error({ err: (err as Error).message, action: e.action }, "audit write failed"); }
}
