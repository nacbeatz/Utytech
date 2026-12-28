import mongoose from "mongoose";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../config.ts";
import { connect } from "../db.ts";
import { Document, ImportJob, User } from "../models/index.ts";
import { HttpError } from "../middleware/errors.ts";
import { commitImport, uploadImport, validateImport } from "../services/imports.ts";
import { fileStore, requireKind } from "../services/files.ts";
import { sha256 } from "../importers/readers.ts";
import { audit } from "../services/audit.ts";

/** Runs the normal import pipeline over a folder: recognised layouts are imported, the rest stored as pending documents. */
const dir = process.argv[2];
if (!dir) { console.error("Usage: npm run load-data -- <folder>"); process.exit(1); }
const config = loadConfig(); await connect(config.MONGODB_URI);
const admin = await User.findOne({ role: "administrator", active: true }).lean();
if (!admin) throw new Error("Create an administrator first (npm run seed:dev or npm run create-admin)");
const who = { id: String(admin._id), name: admin.name }, store = fileStore(config.UPLOAD_DIR);
for (const name of (await readdir(dir)).filter((f) => /\.(xlsx|pdf)$/i.test(f)).sort((a, b) => Number(/panels/i.test(b)) - Number(/panels/i.test(a)))) {
  const buffer = await readFile(path.join(dir, name)), hash = sha256(buffer);
  if (await ImportJob.exists({ sha256: hash, status: "committed" }) || await Document.exists({ sha256: hash })) { console.log(`= ${name}: already loaded`); continue; }
  try {
    const job = await uploadImport(store, { buffer, name }, who);
    if (!job.worksheets.some((w) => w.supported)) { await ImportJob.deleteOne({ _id: job._id }); throw new HttpError(422, "unsupported_layout", ""); }
    const checked = await validateImport(store, String(job._id), {}, who);
    if (checked.summary.counts.conflict) { console.log(`! ${name}: ${checked.summary.counts.conflict} conflicts need review in Imports`); continue; }
    console.log(`+ ${name}:`, JSON.stringify((await commitImport(String(job._id), who)).summary.applied));
  } catch (e) {
    if (!(e instanceof HttpError) || e.code !== "unsupported_layout") throw e;
    const { kind, mime } = requireKind(buffer, ["pdf", "xlsx"]);
    const d = await Document.create({ title: name.replace(/\.\w+$/, ""), type: "source file", originalName: name, storedName: await store.save(buffer, kind), mime, size: buffer.length, sha256: hash, uploadedBy: who.id, uploadedByName: who.name });
    await audit(who, { action: "document.upload", entity: "document", entityId: d._id });
    console.log(`~ ${name}: stored as a document awaiting approval`);
  }
}
await mongoose.disconnect();
