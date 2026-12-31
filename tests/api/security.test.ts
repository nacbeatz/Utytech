import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importFile, login, PASSWORD, signIn, start } from "./harness.ts";
import { workbook } from "./fixtures.ts";
import { loadConfig } from "../../apps/api/src/config.ts";
import { createUser } from "../../apps/api/src/services/auth.ts";
import { RateLimitHit, User } from "../../apps/api/src/models/index.ts";

let ctx: Awaited<ReturnType<typeof start>>, equipmentId: string, circuitId: string, jobId: string;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
beforeAll(async () => {
  ctx = await start(); const job = await importFile(ctx, await workbook(), "w.xlsx"); jobId = job._id;
  await ctx.as("administrator").post(`/imports/${jobId}/commit`).expect(200);
  const c = (await ctx.as("viewer").get("/search?q=03.LA001")).body.circuits[0]; circuitId = c._id; equipmentId = c.source._id;
});
afterAll(() => ctx.stop());
const cookieReq = (cookie: string, url: string) => request(ctx.app).get(`/api${url}`).set("Cookie", cookie);

describe("authorization matrix", () => {
  const X = "a".repeat(24), reason = "r";
  const cases: [string, "get" | "post" | "patch" | "delete", () => string, object | undefined, string[]][] = [
    ["create equipment", "post", () => "/equipment", {}, ["viewer", "electrician"]],
    ["patch equipment", "patch", () => `/equipment/${equipmentId}`, { revision: 0, reason }, ["viewer", "electrician", "engineer"]],
    ["patch location", "patch", () => `/equipment/${equipmentId}/location`, { revision: 0, reason }, ["viewer", "electrician", "engineer"]],
    ["place on a wall", "post", () => "/locations/walls", { items: [{ id: equipmentId, revision: 0 }], wall: "front", reason }, ["viewer", "electrician", "engineer"]],
    ["add a room", "post", () => "/rooms", { name: "x", building: "UTB", zone: "Y1", levelM: 0, wall: "back" }, ["viewer", "electrician", "engineer"]],
    ["change a room", "patch", () => `/rooms/${X}`, { revision: 0, reason, name: "x", building: "UTB", zone: "Y1", levelM: 0, wall: "back" }, ["viewer", "electrician", "engineer"]],
    ["remove a room", "delete", () => `/rooms/${X}`, { revision: 0, reason }, ["viewer", "electrician", "engineer"]],
    ["set the compass", "patch", () => "/site", { heading: 90, reason }, ["viewer", "electrician", "engineer"]],
    ["merge", "post", () => `/equipment/${equipmentId}/merge`, { duplicateId: X, reason }, ["viewer", "electrician", "engineer"]],
    ["patch circuit", "patch", () => `/circuits/${circuitId}`, { revision: 0, reason, verify: true }, ["viewer", "electrician", "engineer"]],
    ["add test", "post", () => `/circuits/${circuitId}/insulation-tests`, {}, ["viewer", "electrician"]],
    ["upload document", "post", () => "/documents", {}, ["viewer", "electrician"]],
    ["review document", "patch", () => `/documents/${X}/review`, { approvalStatus: "approved" }, ["viewer", "electrician"]],
    ["create guide", "post", () => "/diagnostic-guides", {}, ["viewer", "electrician"]],
    ["approve guide", "post", () => `/diagnostic-guides/${X}/approve`, {}, ["viewer", "electrician"]],
    ["fault report", "post", () => "/fault-reports", {}, ["viewer"]],
    ["fault photo", "post", () => `/fault-reports/${X}/photos`, {}, ["viewer"]],
    ["read fault reports", "get", () => "/fault-reports", undefined, ["viewer"]],
    ["read equipment fault reports", "get", () => `/equipment/${equipmentId}/fault-reports`, undefined, ["viewer"]],
    ["read equipment maintenance", "get", () => `/equipment/${equipmentId}/maintenance-records`, undefined, ["viewer"]],
    ["maintenance", "post", () => "/maintenance-records", {}, ["viewer"]],
    ["complete maintenance", "post", () => `/maintenance-records/${X}/complete`, {}, ["viewer"]],
    ["location report", "post", () => `/equipment/${equipmentId}/location-reports`, { note: "x" }, ["viewer"]],
    ["read imports", "get", () => "/imports", undefined, ["viewer", "electrician"]],
    ["preview import", "get", () => `/imports/${jobId}/preview`, undefined, ["viewer", "electrician"]],
    ["resolve import", "post", () => `/imports/${jobId}/resolve`, {}, ["viewer", "electrician"]],
    ["upload import", "post", () => "/imports/upload", {}, ["viewer", "electrician", "engineer"]],
    ["validate import", "post", () => `/imports/${jobId}/validate`, {}, ["viewer", "electrician", "engineer"]],
    ["commit import", "post", () => `/imports/${jobId}/commit`, {}, ["viewer", "electrician", "engineer"]],
    ["revert import", "post", () => `/imports/${jobId}/revert`, { reason }, ["viewer", "electrician", "engineer"]],
    ["list users", "get", () => "/users", undefined, ["viewer", "electrician", "engineer"]],
    ["create user", "post", () => "/users", {}, ["viewer", "electrician", "engineer"]],
    ["patch user", "patch", () => `/users/${X}`, { role: "administrator" }, ["viewer", "electrician", "engineer"]],
    ["audit log", "get", () => "/audit-logs", undefined, ["viewer", "electrician", "engineer"]],
  ];
  it.each(cases)("%s is refused below its role", async (_n, method, url, body, denied) => {
    for (const role of denied) expect((await ctx.as(role as any)[method](url()).send(body)).status, role).toBe(403);
    expect((await request(ctx.app)[method](`/api${url()}`).set("X-Requested-With", "utilitytech").send(body)).status).toBe(401);
  });
  it("reads need a session too", async () => { for (const u of ["/dashboard", "/search?q=a", "/equipment", "/circuits", "/documents", "/locations", "/locations/map", "/site", "/diagnostic-guides"]) await request(ctx.app).get(`/api${u}`).expect(401); });
});

describe("sessions", () => {
  it("cookie is httpOnly and strict; the body carries no token", async () => {
    const r = await signIn(ctx.app, "viewer");
    expect(r.headers["set-cookie"]![0]).toMatch(/HttpOnly/); expect(r.headers["set-cookie"]![0]).toMatch(/SameSite=Strict/); expect(JSON.stringify(r.body)).not.toMatch(/token|passwordHash/i);
  });
  it("logout, password change, role change and disabling all end old sessions", async () => {
    const admin = ctx.as("administrator"), username = "temp";
    const u = await createUser({ username, name: "T", role: "engineer", password: PASSWORD });
    const post = (cookie: string, url: string, body = {}) => request(ctx.app).post(`/api${url}`).set("Cookie", cookie).set("X-Requested-With", "utilitytech").send(body);
    let c = await login(ctx.app, username); await post(c, "/auth/logout").expect(204); await cookieReq(c, "/auth/me").expect(401);
    c = await login(ctx.app, username); await post(c, "/auth/change-password", { currentPassword: PASSWORD, newPassword: "password1" }).expect(400);
    await post(c, "/auth/change-password", { currentPassword: PASSWORD, newPassword: "Another-Horse-10" }).expect(204); await cookieReq(c, "/auth/me").expect(401);
    c = await login(ctx.app, username, "Another-Horse-10"); await admin.patch(`/users/${u._id}`).send({ role: "viewer" }).expect(200); await cookieReq(c, "/auth/me").expect(401);
    c = await login(ctx.app, username, "Another-Horse-10"); await admin.patch(`/users/${u._id}`).send({ active: false }).expect(200); await cookieReq(c, "/auth/me").expect(401);
    await signIn(ctx.app, username, "Another-Horse-10").expect(401);
  });
  it("refuses cross-site writes, forged tokens and operator injection", async () => {
    const c = await login(ctx.app, "administrator");
    await request(ctx.app).post("/api/auth/logout").set("Cookie", c).expect(403);
    await request(ctx.app).post("/api/auth/logout").set("Cookie", c).set("X-Requested-With", "utilitytech").set("Origin", "https://evil.example").expect(403);
    await cookieReq("ut_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiJhIn0.", "/auth/me").expect(401);
    await request(ctx.app).post("/api/auth/login").set("X-Requested-With", "utilitytech").send({ username: { $ne: null }, password: { $ne: null } }).expect(400);
    await ctx.as("viewer").get("/equipment?q=a&q=b").expect(400);
    expect((await ctx.as("viewer").get("/search?q[$ne]=x")).status).toBe(400);
    await ctx.as("viewer").get("/equipment?limit=99999999").expect(400);
    const r = await request(ctx.app).get("/api/health").set("Origin", "https://evil.example"); expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("locks an account after repeated failures without revealing it, and rate-limits the address", async () => {
    await createUser({ username: "lock", name: "L", role: "viewer", password: PASSWORD });
    const unknown = await signIn(ctx.app, "nobody", "x");
    for (let i = 0; i < 5; i++) await signIn(ctx.app, "lock", "wrong");
    const locked = await signIn(ctx.app, "lock"); expect(locked.status).toBe(401); expect(locked.body).toEqual(unknown.body);
    let last = 0; for (let i = 0; i < 16; i++) last = (await signIn(ctx.app, "nobody", "x")).status;
    expect(last).toBe(429); await RateLimitHit.deleteMany({});
  });
  it("usernames ignore case, are unique and restricted; an administrator reset ends old sessions", async () => {
    const admin = ctx.as("administrator"), body = { username: "J.Smith", name: "J", role: "viewer", password: PASSWORD };
    const u = (await admin.post("/users").send(body).expect(201)).body; expect(u.username).toBe("j.smith");
    await admin.post("/users").send({ ...body, username: "j.SMITH" }).expect(409);
    for (const username of ["ab", "a b c", "<script>", "x".repeat(41)]) await admin.post("/users").send({ ...body, username }).expect(400);
    const c = await login(ctx.app, "J.SMITH"); await admin.patch(`/users/${u._id}`).send({ password: "Another-Horse-10" }).expect(200);
    await cookieReq(c, "/auth/me").expect(401); await signIn(ctx.app, "j.smith").expect(401); await login(ctx.app, "j.smith", "Another-Horse-10");
  });
  it("users API never exposes hashes and an administrator cannot demote themself", async () => {
    const admin = ctx.as("administrator"), list = await admin.get("/users"); expect(JSON.stringify(list.body)).not.toContain("argon2");
    const me = await User.findOne({ username: "administrator" }).lean(); await admin.patch(`/users/${me!._id}`).send({ role: "viewer" }).expect(409);
  });
});

describe("documents and reports", () => {
  it("pending documents stay hidden from viewers on every path", async () => {
    const eng = ctx.as("engineer"), v = ctx.as("viewer");
    const d = (await eng.post("/documents").field("title", "Panel photo").field("type", "photograph").field("equipmentIds", JSON.stringify([equipmentId])).attach("file", PNG, "../../x.png").expect(201)).body;
    expect(d.storedName).toBeUndefined(); expect(d.originalName).not.toMatch(/\//);
    await v.get(`/documents/${d._id}/file`).expect(404); expect((await v.get(`/equipment/${equipmentId}/documents`)).body.total).toBe(0); expect((await v.get("/documents?status=pending")).body.total).toBe(0);
    await eng.patch(`/documents/${d._id}/review`).send({ approvalStatus: "approved" }).expect(200);
    const f = await v.get(`/documents/${d._id}/file`).expect(200); expect(f.headers["x-content-type-options"]).toBe("nosniff"); expect((await v.get(`/equipment/${equipmentId}/documents`)).body.total).toBe(1);
  });
  it("rejects disguised and oversized files", async () => {
    const eng = ctx.as("engineer");
    await eng.post("/documents").field("title", "x").field("type", "photograph").attach("file", Buffer.from("<svg onload=alert(1)>"), { filename: "x.png", contentType: "image/png" }).expect(415);
    await eng.post("/documents").field("title", "x").field("type", "photograph").attach("file", Buffer.alloc(26 * 1024 * 1024), "x.png").expect(413);
  });
  it("measurements need an authorization reference and the circuit must belong to the equipment", async () => {
    const el = ctx.as("electrician"), base = { equipmentId, symptom: "no_power", observations: "No light", measurements: [{ quantity: "U L1-L2", value: "0", unit: "V" }] };
    await el.post("/fault-reports").send(base).expect(400);
    const f = await el.post("/fault-reports").send({ ...base, authorizationReference: "PTW-12", circuitId }).expect(201); expect(f.body.reportedByName).toBe("electrician");
    const other = (await el.get("/equipment/BH-MDP")).body._id; await el.post("/fault-reports").send({ ...base, equipmentId: other, circuitId, authorizationReference: "x" }).expect(404);
    await el.post("/fault-reports").send({ ...base, authorizationReference: "x", reportedBy: "a".repeat(24) }).expect(400);
    const named = [(await el.get("/fault-reports")).body, (await el.get(`/equipment/${equipmentId}/fault-reports`)).body].map((b) => b.items.find((x: any) => x._id === f.body._id).circuitName);
    const c = (await el.get(`/equipment/${equipmentId}/circuits?limit=100`)).body.items.find((x: any) => x._id === String(circuitId));
    const label = [c.feederReference, c.destinationText].filter(Boolean).join(" · "); expect(label).not.toBe(""); expect(named).toEqual([label, label]);
    await el.post("/maintenance-records").send({ equipmentId, type: "repair", title: "Replace lamp" }).expect(201);
    expect((await el.get("/dashboard")).body.openMaintenanceIssues).toBe(2);
  });
  it("electricians attach photographs only, and only to a fault; others wait for approval", async () => {
    const el = ctx.as("electrician"), v = ctx.as("viewer");
    const f = (await el.post("/fault-reports").send({ equipmentId, symptom: "no_power", observations: "Dark" }).expect(201)).body;
    await el.post(`/fault-reports/${f._id}/photos`).attach("file", Buffer.from("%PDF-1.7"), "x.png").expect(415);
    await el.post(`/fault-reports/${"a".repeat(24)}/photos`).attach("file", PNG, "x.png").expect(404);
    const d = (await el.post(`/fault-reports/${f._id}/photos`).attach("file", PNG, "x.png").expect(201)).body;
    expect(d).toMatchObject({ approvalStatus: "pending", type: "photograph", equipmentIds: [equipmentId] });
    await el.get(`/documents/${d._id}/file`).expect(200); await v.get(`/documents/${d._id}/file`).expect(404);
    expect((await v.get("/documents")).body.items.some((x: any) => x._id === d._id)).toBe(false);
    await el.patch(`/documents/${d._id}/review`).send({ approvalStatus: "approved" }).expect(403);
  });
  it("only administrators edit a circuit, and a refused or malformed edit changes nothing", async () => {
    const before = (await ctx.as("viewer").get(`/circuits/${circuitId}`)).body, body = { revision: before.revision, reason: "x", feederReference: "99.X", protection: { model: "M" } };
    for (const role of ["viewer", "electrician", "engineer"] as const) await ctx.as(role).patch(`/circuits/${circuitId}`).send(body).expect(403);
    await ctx.as("administrator").patch(`/circuits/${circuitId}`).send({ ...body, feederReference: "x".repeat(61) }).expect(400);
    await ctx.as("administrator").patch(`/circuits/${circuitId}`).send({ ...body, feederReference: { $ne: null } }).expect(400);
    const after = (await ctx.as("viewer").get(`/circuits/${circuitId}`)).body; expect(after.revision).toBe(before.revision); expect(after.feederReference).toBe(before.feederReference);
  });
  it("draft guides are invisible until approved", async () => {
    const g = (await ctx.as("engineer").post("/diagnostic-guides").send({ symptom: "no_power", title: "G", sourceReference: "Site procedure 1", steps: ["Check permit"] }).expect(201)).body;
    expect((await ctx.as("electrician").get("/diagnostic-guides?symptom=no_power")).body.items).toHaveLength(0);
    await ctx.as("engineer").post(`/diagnostic-guides/${g._id}/approve`).expect(200);
    expect((await ctx.as("electrician").get("/diagnostic-guides?symptom=no_power")).body.items).toHaveLength(1);
  });
});

describe("configuration", () => {
  const ok = { NODE_ENV: "production", MONGODB_URI: "mongodb://x/y", JWT_SECRET: "s".repeat(48), APP_ORIGIN: "https://ut.example", UPLOAD_DIR: "/u" };
  it("refuses to start with missing secrets or plain http in production", () => {
    expect(loadConfig(ok).secureCookies).toBe(true);
    for (const bad of [{ JWT_SECRET: undefined }, { JWT_SECRET: "short" }, { MONGODB_URI: undefined }, { APP_ORIGIN: "http://ut.example" }, { APP_ORIGIN: undefined }, { UPLOAD_DIR: undefined }, { JWT_SECRET: "s".repeat(43) }, { FILE_STORE: "cloud" }]) expect(() => loadConfig({ ...ok, ...bad } as any)).toThrow(/Invalid configuration/);
    // Render gives the address of the service and a secret of 32 random bytes in base64.
    expect(loadConfig({ ...ok, APP_ORIGIN: undefined, UPLOAD_DIR: undefined, FILE_STORE: "database", JWT_SECRET: Buffer.alloc(32, 7).toString("base64"), RENDER_EXTERNAL_URL: "https://ut.onrender.com" } as any)).toMatchObject({ APP_ORIGIN: "https://ut.onrender.com", secureCookies: true });
    expect(loadConfig({ ...ok, RENDER_EXTERNAL_URL: "https://ut.onrender.com" }).APP_ORIGIN).toBe("https://ut.example");
  });
});
