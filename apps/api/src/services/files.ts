import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import type { Config } from "../config.ts";
import { HttpError, notFound } from "../middleware/errors.ts";

const KINDS = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;
export type FileKind = keyof typeof KINDS;

/** Type comes from the file's own bytes; the client's name and MIME type are ignored. */
export function sniff(b: Buffer): FileKind | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (b.subarray(0, 4).toString("latin1") === "PK\x03\x04" && b.includes("xl/workbook.xml")) return "xlsx";
  return null;
}
export function requireKind(b: Buffer, allowed: FileKind[]) {
  const kind = sniff(b);
  if (!kind || !allowed.includes(kind)) throw new HttpError(415, "unsupported_file", `Only these file types are accepted: ${allowed.join(", ")}`);
  return { kind, mime: KINDS[kind] };
}

export const NAME = /^[0-9a-f-]{36}\.(pdf|png|jpg|webp|xlsx)$/;
const checked = (name: string) => { if (!NAME.test(name)) throw new HttpError(400, "invalid_file", "Invalid file"); return name; };
export interface FileStore { save(buf: Buffer, kind: FileKind): Promise<string>; read(name: string): Promise<Buffer>; remove(name: string): Promise<void> }
export const BUCKET = "files";
/** Files in MongoDB (GridFS), so the database backup holds everything. */
export function databaseStore(db: () => mongoose.mongo.Db = () => mongoose.connection.db!): FileStore & { put(name: string, buf: Buffer): Promise<void> } {
  const bucket = () => new mongoose.mongo.GridFSBucket(db(), { bucketName: BUCKET });
  const put = (name: string, buf: Buffer) => new Promise<void>((done, fail) => void bucket().openUploadStream(checked(name)).on("finish", () => done()).on("error", fail).end(buf));
  const find = (name: string) => bucket().find({ filename: checked(name) }).limit(1).next();
  return {
    put,
    async save(buf, kind) { const name = `${randomUUID()}.${kind}`; await put(name, buf); return name; },
    async read(name) { const f = await find(name); if (!f) throw notFound("File"); const parts: Buffer[] = []; for await (const c of bucket().openDownloadStream(f._id)) parts.push(c as Buffer); return Buffer.concat(parts); },
    async remove(name) { const f = await find(name).catch(() => null); if (f) await bucket().delete(f._id).catch(() => {}); },
  };
}
export const openStore = (c: Config): FileStore => c.FILE_STORE === "database" ? databaseStore() : diskStore(c.UPLOAD_DIR!);
export function diskStore(dir: string): FileStore {
  const locate = (name: string) => path.join(dir, checked(name));
  return {
    async save(buf: Buffer, kind: FileKind) { await mkdir(dir, { recursive: true, mode: 0o700 }); const name = `${randomUUID()}.${kind}`; await writeFile(locate(name), buf, { mode: 0o600, flag: "wx" }); return name; },
    read: (name: string) => readFile(locate(name)),
    remove: (name: string) => unlink(locate(name)).catch(() => {}),
  };
}
export const safeName = (n: string) => Buffer.from(n, "latin1").toString("utf8").replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 200) || "file";
