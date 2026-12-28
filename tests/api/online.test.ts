import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetPassword } from "../../apps/api/src/services/auth.ts";
import { databaseAddress } from "../../apps/api/src/services/address.ts";
import { databaseStore } from "../../apps/api/src/services/files.ts";
import { moveData } from "../../apps/api/src/services/move.ts";
import { importFile, PASSWORD, signIn, start } from "./harness.ts";
import { registerPdf } from "./fixtures.ts";

/** The app as it runs online: one service, with the files in the database. */
let ctx: Awaited<ReturnType<typeof start>>, web: string;
beforeAll(async () => {
  web = await mkdtemp(path.join(tmpdir(), "ut-web-")); await mkdir(path.join(web, "assets")); await writeFile(path.join(web, "index.html"), "<title>UtilityTech</title>"); await writeFile(path.join(web, "assets/app-1.js"), "1"); await writeFile(path.join(web, ".secret"), "x");
  ctx = await start("http://localhost:5180", { FILE_STORE: "database", WEB_DIR: web });
});
afterAll(async () => { await ctx.stop(); await rm(web, { recursive: true, force: true }); });

describe("one online service", () => {
  it("delivers the pages with a strict policy, and keeps the API closed", async () => {
    for (const url of ["/", "/locations?building=UTB", "/equipment/UT-DPG.3"]) { const r = await request(ctx.app).get(url).expect(200); expect(r.text).toContain("UtilityTech"); expect(r.headers["cache-control"]).toBe("no-cache"); expect(r.headers["content-security-policy"]).toMatch(/default-src 'self'.*object-src 'none'.*frame-ancestors 'none'/); expect(r.headers["content-security-policy"]).not.toMatch(/script-src|unsafe-eval/); }
    expect((await request(ctx.app).get("/assets/app-1.js").expect(200)).headers["cache-control"]).toContain("immutable");
    for (const url of ["/assets/gone.js", "/.env", "/../package.json", "/%2e%2e/package.json", "/.secret", "/index.php"]) expect((await request(ctx.app).get(url)).status, url).toBe(404);
    for (const url of ["/api/equipment", "/api/locations/map", "/API/equipment", "/api/unknown"]) { const r = await request(ctx.app).get(url); expect(r.status, url).toBe(401); expect(r.text).not.toContain("<title>"); }
    expect((await request(ctx.app).post("/")).status).toBe(404); await request(ctx.app).get("/api/health").expect(200);
  });
  it("keeps files in the database, and only gives them to people who may see them", async () => {
    const pdf = registerPdf(), store = databaseStore(), name = await store.save(pdf, "pdf"); expect((await store.read(name)).equals(pdf)).toBe(true); await store.remove(name); await expect(store.read(name)).rejects.toMatchObject({ status: 404 });
    for (const bad of ["../x.pdf", "x", "files", { $ne: null } as any]) await expect((async () => store.read(bad))()).rejects.toMatchObject({ status: 400 });
    await importFile(ctx, pdf, "UT-E Panels.pdf"); expect(await mongoose.connection.db!.collection("files.files").countDocuments()).toBe(1);
    const doc = (await ctx.as("administrator").get("/documents")).body.items[0]; if (doc) { expect((await ctx.as("administrator").get(`/documents/${doc._id}/file`)).status).toBe(200); expect((await request(ctx.app).get(`/api/documents/${doc._id}/file`)).status).toBe(401); }
  });
});
describe("moving the data online", () => {
  const file = "11111111-1111-4111-8111-111111111111.pdf", buf = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(400_000, 5)]), files = { names: [file, ".DS_Store"], read: async () => buf }, to = (n: string) => mongoose.connection.getClient().db(n), who = { username: "administrator", newUsername: "chief" };
  it("copies everything exactly, but only the administrator's account", async () => {
    const from = mongoose.connection.db!, target = to("online"), before = await from.collection("users").find().toArray(), counts = await moveData(from, target, files, who); expect(counts).toMatchObject({ users: 1, files: 1 });
    for (const n of ["importRows", "sourceRecords", "auditLogs"]) expect(await target.collection(n).find().sort({ _id: 1 }).toArray(), n).toEqual(await from.collection(n).find().sort({ _id: 1 }).toArray());
    expect((await target.collection("users").find().toArray()).map((u) => [u.username, u.role])).toEqual([["chief", "administrator"]]); expect(await target.collection("rateLimitHits").countDocuments()).toBe(0); expect((await databaseStore(() => target).read(file)).equals(buf)).toBe(true);
    expect(await from.collection("users").find().toArray()).toEqual(before); expect((await signIn(ctx.app, "administrator", PASSWORD)).status).toBe(200);
    await expect(moveData(from, target, files, who)).rejects.toThrow(/already holds records/); expect(await target.collection("users").countDocuments()).toBe(1);
  });
  it("leaves nothing behind when it fails, and refuses other accounts", async () => {
    const from = mongoose.connection.db!, target = to("broken"); await expect(moveData(from, target, { names: [file], read: async () => { throw new Error("disk"); } }, who)).rejects.toThrow("disk");
    for (const n of await target.listCollections().toArray()) expect(await target.collection(n.name).countDocuments(), n.name).toBe(0);
    await expect(moveData(from, to("other"), files, { username: "engineer", newUsername: "chief" })).rejects.toThrow(/no active administrator/);
  });
});
describe("resetting a password from a terminal", () => {
  it("understands an address however it was pasted, and refuses anything else", () => {
    const u = "mongodb+srv://app:x@host.example/utilitytech?retryWrites=true&w=majority";
    for (const p of [u, ` ${u}\n`, u + u, `"${u}"`, `MONGODB_URI=${u}`]) expect(databaseAddress(p)).toBe(u);
    for (const p of ["", "hello", "https://x.example/y", "mongodb+srv://app:x@host.example/", "mongodb+srv://app:x@host.example", `${u}mongodb://other.example/z`]) expect(databaseAddress(p)).toBeNull();
  });
  it("replaces the password, ends sessions, unlocks the account and is logged", async () => {
    const old = await signIn(ctx.app, "electrician"), cookie = old.headers["set-cookie"]![0]!.split(";")[0]!, me = () => request(ctx.app).get("/api/auth/me").set("Cookie", cookie), next = "Brand-New-Horse-77";
    expect((await me()).status).toBe(200); for (let i = 0; i < 5; i++) await signIn(ctx.app, "electrician", "wrong"); expect((await signIn(ctx.app, "electrician")).status).toBe(401);
    await resetPassword("electrician", next); expect((await me()).status).toBe(401); expect((await signIn(ctx.app, "electrician")).status).toBe(401); expect((await signIn(ctx.app, "electrician", next)).status).toBe(200);
    const log = await mongoose.connection.db!.collection("auditLogs").find({ action: "user.password_reset_terminal" }).toArray(); expect(log).toHaveLength(1); expect(JSON.stringify(log)).not.toContain(next);
  });
  it("refuses weak passwords, unknown and disabled accounts", async () => {
    await expect(resetPassword("engineer", "short")).rejects.toThrow(); await expect(resetPassword("nobody-here", "Brand-New-Horse-77")).rejects.toMatchObject({ status: 404 });
    await mongoose.connection.db!.collection("users").updateOne({ username: "viewer" }, { $set: { active: false } }); await expect(resetPassword("viewer", "Brand-New-Horse-77")).rejects.toMatchObject({ status: 404 });
    expect((await signIn(ctx.app, "engineer")).status).toBe(200);
  });
});
