import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import * as S from "@utilitytech/shared/schemas";
import { SYMPTOMS, can, type Permission } from "@utilitytech/shared/types";
import type { Config } from "../config.ts";
import { actor, allow, authenticate, clearAuthCookie, limiter, parse, setAuthCookie } from "../middleware/security.ts";
import { HttpError, notFound } from "../middleware/errors.ts";
import { AuditLog, Circuit, DiagnosticGuide, Document, Equipment, FaultReport, ImportJob, ImportRow, Location, MaintenanceRecord, User, t } from "../models/index.ts";
import { audit } from "../services/audit.ts";
import { createUser, publicUser, setPassword, verifyLogin } from "../services/auth.ts";
import { requireKind, safeName, type FileStore } from "../services/files.ts";
import * as I from "../services/imports.ts";
import * as R from "../services/records.ts";
import { sha256 } from "../importers/readers.ts";

const id = (v: unknown) => S.objectId.parse(v);
const ref = z.string().trim().min(1).max(200);
const paged = async (model: any, filter: any, q: { page: number; limit: number }, sort: any) => {
  const [items, total] = await Promise.all([model.find(filter).sort(sort).skip((q.page - 1) * q.limit).limit(q.limit).lean(), model.countDocuments(filter)]);
  return { items, total, page: q.page, limit: q.limit };
};

export function apiRoutes(config: Config, store: FileStore) {
  const r = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1, fields: 10, fieldSize: 10_000 } }).single("file");
  const fileOf = (req: any) => { if (!req.file) throw new HttpError(400, "missing_file", "Choose a file to upload"); return { buffer: req.file.buffer as Buffer, name: safeName(req.file.originalname) }; };

  // ---- Session ----
  const loginLimit = limiter("login", 15 * 60_000, 15, { skipSuccessfulRequests: true });
  r.post("/auth/login", loginLimit, async (req, res) => {
    const b = parse(S.loginSchema, req.body);
    try {
      const user = await verifyLogin(b.username, b.password);
      await setAuthCookie(config, res, user);
      await audit({ id: String(user._id), name: user.name, ip: req.ip }, { action: "auth.login" });
      res.json({ user: publicUser(user) });
    } catch (e) { await audit(null, { action: "auth.login_failed", changes: { ip: req.ip } }); throw e; }
  });

  r.use(authenticate(config));
  r.use(limiter("api", 60_000, 600, { keyGenerator: (req: any) => req.user.id }));
  r.get("/auth/me", (req, res) => void res.json({ user: req.user }));
  r.post("/auth/logout", async (req, res) => {
    await User.updateOne({ _id: req.user!.id }, { $inc: { tokenVersion: 1 } });
    clearAuthCookie(config, res); await audit(actor(req), { action: "auth.logout" }); res.status(204).end();
  });
  r.post("/auth/change-password", limiter("change-password", 15 * 60_000, 10, { keyGenerator: (req: any) => req.user.id }), async (req, res) => {
    const b = parse(S.changePasswordSchema, req.body);
    await verifyLogin(req.user!.username, b.currentPassword).catch(() => { throw new HttpError(400, "invalid_password", "The current password is incorrect"); });
    const user = await setPassword(req.user!.id, b.newPassword);
    await setAuthCookie(config, res, user); await audit(actor(req), { action: "auth.password_changed" }); res.status(204).end();
  });

  // ---- Reading records ----
  const read = allow("records:read"), approve = allow("technical:approve"), edit = allow("records:edit");
  r.get("/dashboard", read, async (_req, res) => void res.json(await R.dashboard()));
  r.get("/search", read, async (req, res) => { const q = parse(S.searchQuery, req.query); res.json(await R.search(q.q, q.limit)); });
  r.get("/equipment", read, async (req, res) => void res.json(await R.listEquipment(parse(S.equipmentQuery, req.query))));
  r.get("/equipment/:id", read, async (req, res) => void res.json(await R.equipmentDetail(ref.parse(req.params.id))));
  r.get("/equipment/:id/circuits", read, async (req, res) => { const e = await R.loadEquipment(ref.parse(req.params.id)); res.json(await R.listCircuits(parse(S.circuitQuery, req.query), await R.outgoingScope(e._id))); });
  for (const d of ["upstream", "downstream"] as const) r.get(`/equipment/:id/${d}`, read, async (req, res) => void res.json(await R.graph(ref.parse(req.params.id), d, parse(S.graphQuery, req.query).depth)));
  r.get("/equipment/:id/location", read, async (req, res) => {
    const e = await R.equipmentDetail(ref.parse(req.params.id));
    res.json({ location: e.location, verified: e.locationVerified, warning: !e.location ? "Location unknown" : !e.locationVerified ? "Documented location, not verified on site" : null });
  });
  r.get("/circuits", read, async (req, res) => void res.json(await R.listCircuits(parse(S.circuitQuery, req.query))));
  r.get("/circuits/:id", read, async (req, res) => void res.json(await R.circuitDetail(id(req.params.id))));
  r.get("/circuits/:id/insulation-tests", read, async (req, res) => void res.json({ items: await R.circuitTests(id(req.params.id)) }));
  r.get("/locations/map", read, async (_req, res) => void res.json(await R.locationMap()));
  r.get("/site", read, async (_req, res) => void res.json(await R.site()));
  r.get("/locations", read, async (req, res) => void res.json(await paged(Location, {}, parse(S.pageQuery, req.query), { building: 1, levelM: 1, code: 1 })));

  // ---- Technical corrections (engineer, administrator) ----
  r.post("/equipment", approve, async (req, res) => void res.status(201).json(await R.createEquipment(parse(S.createEquipmentSchema, req.body), actor(req))));
  r.patch("/equipment/:id", edit, async (req, res) => void res.json(await R.patchEquipment(id(req.params.id), parse(S.patchEquipmentSchema, req.body), actor(req))));
  r.patch("/equipment/:id/location", edit, async (req, res) => void res.json(await R.patchLocation(id(req.params.id), parse(S.patchLocationSchema, req.body), actor(req))));
  r.post("/locations/walls", edit, async (req, res) => void res.json(await R.setWalls(parse(S.wallsSchema, req.body), actor(req))));
  r.post("/rooms", edit, async (req, res) => void res.status(201).json(await R.createRoom(parse(S.createRoomSchema, req.body), actor(req))));
  r.patch("/rooms/:id", edit, async (req, res) => void res.json(await R.patchRoom(id(req.params.id), parse(S.patchRoomSchema, req.body), actor(req))));
  r.delete("/rooms/:id", edit, async (req, res) => { await R.deleteRoom(id(req.params.id), parse(S.deleteRoomSchema, req.body), actor(req)); res.status(204).end(); });
  r.patch("/site", edit, async (req, res) => void res.json(await R.patchSite(parse(S.siteSchema, req.body), actor(req))));
  r.post("/equipment/:id/merge", edit, async (req, res) => { const b = parse(S.mergeEquipmentSchema, req.body); res.json(await R.mergeEquipment(id(req.params.id), b.duplicateId, b.reason, actor(req))); });
  r.post("/equipment/:id/circuits", edit, async (req, res) => { const e = await R.loadEquipment(ref.parse(req.params.id)); res.status(201).json(await R.createCircuit(e._id, parse(S.createCircuitSchema, req.body), actor(req))); });
  r.delete("/circuits/:id", edit, async (req, res) => { await R.deleteCircuit(id(req.params.id), parse(S.deleteCircuitSchema, req.body), actor(req)); res.status(204).end(); });
  r.patch("/circuits/:id", edit, async (req, res) => void res.json(await R.patchCircuit(id(req.params.id), parse(S.patchCircuitSchema, req.body), actor(req))));
  r.post("/circuits/:id/insulation-tests", approve, async (req, res) => void res.status(201).json(await R.addTest(id(req.params.id), parse(S.createTestSchema, req.body), actor(req))));

  // ---- Diagnosis and maintenance ----
  const write = allow("reports:write"), readReports = allow("reports:read");
  r.post("/equipment/:id/location-reports", write, async (req, res) => { await R.reportLocation(id(req.params.id), parse(S.locationReportSchema, req.body).note, actor(req)); res.status(201).json({ ok: true }); });
  r.get("/diagnostic-guides", read, async (req, res) => {
    const symptom = S.faultReportSchema.shape.symptom.optional().parse(req.query.symptom);
    res.json({ items: await DiagnosticGuide.find({ ...(symptom ? { symptom } : {}), ...(can(req.user!.role, "pending:read") ? {} : { approvalStatus: "approved" }) }).sort({ title: 1 }).limit(200).lean() });
  });
  r.post("/diagnostic-guides", approve, async (req, res) => { const b = parse(S.guideSchema, req.body); const g = await DiagnosticGuide.create({ ...b, createdBy: req.user!.id }); await audit(actor(req), { action: "guide.create", entity: "guide", entityId: g._id }); res.status(201).json(g); });
  r.post("/diagnostic-guides/:id/approve", approve, async (req, res) => {
    const g = await DiagnosticGuide.findOneAndUpdate({ _id: id(req.params.id), approvalStatus: "draft" }, { approvalStatus: "approved", approvedBy: req.user!.id, approvedByName: req.user!.name, approvedAt: new Date() }, { returnDocument: "after" }).lean();
    if (!g) throw notFound("Draft guide"); await audit(actor(req), { action: "guide.approve", entity: "guide", entityId: g._id }); res.json(g);
  });
  const checkTargets = async (b: { equipmentId: string; circuitId: string | null }) => {
    const e = await Equipment.findOne({ _id: b.equipmentId, mergedIntoId: null }).lean(); if (!e) throw notFound("Equipment");
    if (b.circuitId && !await Circuit.exists({ _id: b.circuitId, $or: [{ sourceEquipmentId: e._id }, { destinationEquipmentId: e._id }] })) throw notFound("Circuit");
  };
  /** Adds what the report's circuit feeds, or its feeder number, so a fault on one machine of a large panel can be told apart. */
  const withCircuit = async (items: any[]) => {
    const ids = items.map((f) => f.circuitId).filter(Boolean); if (!ids.length) return items.map((f) => ({ ...f, circuitName: null }));
    const names = new Map((await Circuit.find({ _id: t({ $in: ids }) }).select("feederReference destinationText").lean()).map((c: any) => [String(c._id), [c.feederReference, c.destinationText].filter(Boolean).join(" · ") || null]));
    return items.map((f) => ({ ...f, circuitName: names.get(String(f.circuitId)) ?? null }));
  };
  r.get("/fault-reports", readReports, async (req, res) => {
    const q = parse(S.pageQuery.extend({ status: z.enum(["open", "in_progress", "resolved"]).optional() }), req.query);
    const page = await paged(FaultReport, q.status ? { status: q.status } : {}, q, { createdAt: -1 });
    const names = new Map((await Equipment.find({ _id: t({ $in: page.items.map((f: any) => f.equipmentId) }) }).select("equipmentId").lean()).map((e) => [String(e._id), e.equipmentId]));
    res.json({ ...page, items: (await withCircuit(page.items)).map((f: any) => ({ ...f, equipmentName: names.get(String(f.equipmentId)) ?? null })) });
  });
  r.post("/fault-reports", write, async (req, res) => {
    const b = parse(S.faultReportSchema, req.body); await checkTargets(b);
    const f = await FaultReport.create({ ...b, reportedBy: req.user!.id, reportedByName: req.user!.name });
    await audit(actor(req), { action: "fault.create", entity: "faultReport", entityId: f._id }); res.status(201).json(f);
  });
  r.patch("/fault-reports/:id", write, async (req, res) => {
    const b = parse(S.patchFaultSchema, req.body);
    const f = await FaultReport.findByIdAndUpdate(id(req.params.id), { $set: b }, { returnDocument: "after" }).lean(); if (!f) throw notFound("Fault report");
    await audit(actor(req), { action: "fault.update", entity: "faultReport", entityId: f._id, changes: b }); res.json(f);
  });
  const uploadLimit = limiter("uploads", 60_000, 30, { keyGenerator: (req: any) => req.user.id });
  r.post("/fault-reports/:id/photos", write, uploadLimit, upload, async (req, res) => {
    const f = await FaultReport.findById(id(req.params.id)).lean(); if (!f) throw notFound("Fault report");
    if (await Document.countDocuments({ faultReportId: f._id }) >= 20) throw new HttpError(409, "too_many_photos", "This report already has 20 photographs");
    const file = fileOf(req), { kind, mime } = requireKind(file.buffer, ["png", "jpg", "webp"]);
    const storedName = await store.save(file.buffer, kind);
    const d = await Document.create({ title: `Fault photograph: ${SYMPTOMS[f.symptom as keyof typeof SYMPTOMS]}`, type: "photograph", equipmentIds: [f.equipmentId], faultReportId: f._id, originalName: file.name, storedName, mime, size: file.buffer.length, sha256: sha256(file.buffer), uploadedBy: req.user!.id, uploadedByName: req.user!.name });
    await audit(actor(req), { action: "fault.photo", entity: "faultReport", entityId: f._id, changes: { documentId: d._id } });
    res.status(201).json(await Document.findById(d._id).lean());
  });
  r.get("/equipment/:id/fault-reports", readReports, async (req, res) => { const e = await R.loadEquipment(ref.parse(req.params.id)); const page = await paged(FaultReport, { equipmentId: e._id }, parse(S.pageQuery, req.query), { createdAt: -1 }); res.json({ ...page, items: await withCircuit(page.items) }); });
  r.get("/equipment/:id/maintenance-records", readReports, async (req, res) => { const e = await R.loadEquipment(ref.parse(req.params.id)); res.json(await paged(MaintenanceRecord, { equipmentId: e._id }, parse(S.pageQuery, req.query), { createdAt: -1 })); });
  r.post("/maintenance-records", write, async (req, res) => {
    const b = parse(S.maintenanceSchema, req.body); await checkTargets(b);
    if (b.faultReportId && !await FaultReport.exists({ _id: b.faultReportId, equipmentId: b.equipmentId })) throw notFound("Fault report");
    const m = await MaintenanceRecord.create({ ...b, performedAt: b.performedAt ? new Date(b.performedAt) : null, recordedBy: req.user!.id, recordedByName: req.user!.name });
    await audit(actor(req), { action: "maintenance.create", entity: "maintenanceRecord", entityId: m._id }); res.status(201).json(m);
  });
  r.post("/maintenance-records/:id/complete", write, async (req, res) => {
    const m = await MaintenanceRecord.findOneAndUpdate({ _id: id(req.params.id), status: "open" }, { status: "completed", performedAt: new Date() }, { returnDocument: "after" }).lean(); if (!m) throw notFound("Open maintenance record");
    await audit(actor(req), { action: "maintenance.complete", entity: "maintenanceRecord", entityId: m._id }); res.json(m);
  });

  // ---- Documents: only approved ones are visible below engineer, on every path ----
  // Everyone sees approved documents; people without review rights also see what they sent in themselves.
  const visible = (req: any): any => can(req.user.role, "pending:read") ? {} : { $or: [{ approvalStatus: "approved" }, { uploadedBy: req.user.id }] };
  r.get("/documents", read, async (req, res) => {
    const q = parse(S.documentQuery, req.query), rx = q.q ? t({ $regex: R.escapeRegex(q.q), $options: "i" }) : null;
    res.json(await paged(Document, { $and: [visible(req), q.status ? { approvalStatus: q.status } : {}, rx ? { $or: [{ title: rx }, { drawingNumber: rx }, { originalName: rx }] } : {}] }, q, { createdAt: -1 }));
  });
  r.get("/equipment/:id/documents", read, async (req, res) => { const e = await R.loadEquipment(ref.parse(req.params.id)); res.json(await paged(Document, { equipmentIds: e._id, ...visible(req) }, parse(S.pageQuery, req.query), { createdAt: -1 })); });
  r.post("/documents", allow("documents:upload"), uploadLimit, upload, async (req, res) => {
    const f = fileOf(req), m = parse(S.documentMetaSchema, req.body), { kind, mime } = requireKind(f.buffer, ["pdf", "png", "jpg", "webp", "xlsx"]);
    if (await Equipment.countDocuments({ _id: t({ $in: m.equipmentIds }) }) !== new Set(m.equipmentIds).size) throw notFound("Linked equipment");
    const storedName = await store.save(f.buffer, kind);
    const d = await Document.create({ ...m, originalName: f.name, storedName, mime, size: f.buffer.length, sha256: sha256(f.buffer), uploadedBy: req.user!.id, uploadedByName: req.user!.name });
    await audit(actor(req), { action: "document.upload", entity: "document", entityId: d._id, changes: { title: m.title } });
    res.status(201).json(await Document.findById(d._id).lean());
  });
  r.patch("/documents/:id/review", approve, async (req, res) => {
    const b = parse(S.reviewDocumentSchema, req.body);
    const d = await Document.findByIdAndUpdate(id(req.params.id), { approvalStatus: b.approvalStatus, reviewedByName: req.user!.name, reviewedAt: new Date() }, { returnDocument: "after" }).lean(); if (!d) throw notFound("Document");
    await audit(actor(req), { action: `document.${b.approvalStatus}`, entity: "document", entityId: d._id }); res.json(d);
  });
  r.get("/documents/:id/file", read, async (req, res) => {
    const d = await Document.findOne({ _id: id(req.params.id), ...visible(req) }).select("+storedName").lean(); if (!d) throw notFound("Document");
    const inline = d.mime === "application/pdf" || d.mime!.startsWith("image/");
    res.setHeader("Content-Type", d.mime!); res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(d.originalName!)}`);
    res.send(await store.read(d.storedName!));
  });

  // ---- Imports ----
  const seeImports = allow("imports:read"), manage = allow("imports:manage"), importLimit = limiter("imports", 60_000, 20, { keyGenerator: (req: any) => req.user.id });
  r.get("/imports", seeImports, async (req, res) => void res.json(await paged(ImportJob, {}, parse(S.pageQuery, req.query), { createdAt: -1 })));
  r.post("/imports/upload", manage, importLimit, upload, async (req, res) => void res.status(201).json(await I.uploadImport(store, fileOf(req), actor(req))));
  r.post("/imports/:id/validate", manage, importLimit, async (req, res) => void res.json(await I.validateImport(store, id(req.params.id), parse(S.validateImportSchema, req.body), actor(req))));
  r.get("/imports/:id/status", seeImports, async (req, res) => void res.json(await I.getJob(id(req.params.id))));
  r.get("/imports/:id/preview", seeImports, async (req, res) => {
    const q = parse(S.previewQuery, req.query), job = await I.getJob(id(req.params.id));
    res.json({ job, ...await paged(ImportRow, { importJobId: job._id, ...(q.action ? { action: q.action } : {}), ...(q.flag ? { flags: q.flag } : {}) }, q, { seq: 1 }) });
  });
  r.post("/imports/:id/resolve", approve, async (req, res) => void res.json(await I.resolveConflicts(id(req.params.id), parse(S.resolveConflictsSchema, req.body), actor(req))));
  r.post("/imports/:id/commit", manage, importLimit, async (req, res) => void res.json(await I.commitImport(id(req.params.id), actor(req))));
  r.post("/imports/:id/revert", manage, importLimit, async (req, res) => void res.json(await I.revertImport(id(req.params.id), parse(S.reasonSchema, req.body).reason, actor(req))));

  // ---- Administration ----
  const users = allow("users:manage" satisfies Permission);
  r.get("/users", users, async (_req, res) => void res.json({ items: (await User.find({}).sort({ username: 1 }).limit(500).lean()).map(publicUser) }));
  r.post("/users", users, async (req, res) => { const b = parse(S.createUserSchema, req.body); const u = await createUser(b); await audit(actor(req), { action: "user.create", entity: "user", entityId: u._id, changes: { role: b.role } }); res.status(201).json(u); });
  r.patch("/users/:id", users, async (req, res) => {
    const b = parse(S.patchUserSchema, req.body), target = id(req.params.id);
    if (target === req.user!.id && (b.role || b.active === false)) throw new HttpError(409, "own_account", "You cannot change your own role or disable yourself");
    const u = await User.findByIdAndUpdate(target, { ...(b.role ? { role: b.role } : {}), ...(b.active === undefined ? {} : { active: b.active }), $inc: { tokenVersion: 1 } }, { returnDocument: "after" }); if (!u) throw notFound("User");
    if (b.password) await setPassword(target, b.password);
    await audit(actor(req), { action: "user.update", entity: "user", entityId: target, changes: { role: b.role, active: b.active, passwordReset: !!b.password } }); res.json(publicUser(u));
  });
  r.get("/audit-logs", allow("audit:read"), async (req, res) => void res.json(await paged(AuditLog, {}, parse(S.pageQuery, req.query), { at: -1 })));
  return r;
}
