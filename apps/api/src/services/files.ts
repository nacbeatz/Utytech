import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../middleware/errors.ts";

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

const NAME = /^[0-9a-f-]{36}\.(pdf|png|jpg|webp|xlsx)$/;
export function fileStore(dir: string) {
  const locate = (name: string) => { if (!NAME.test(name)) throw new HttpError(400, "invalid_file", "Invalid file"); return path.join(dir, name); };
  return {
    async save(buf: Buffer, kind: FileKind) { await mkdir(dir, { recursive: true, mode: 0o700 }); const name = `${randomUUID()}.${kind}`; await writeFile(locate(name), buf, { mode: 0o600, flag: "wx" }); return name; },
    read: (name: string) => readFile(locate(name)),
    remove: (name: string) => unlink(locate(name)).catch(() => {}),
  };
}
export type FileStore = ReturnType<typeof fileStore>;
export const safeName = (n: string) => Buffer.from(n, "latin1").toString("utf8").replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 200) || "file";
