import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { ROLES, type Role } from "../../packages/shared/types/index.ts";
import { createApp } from "../../apps/api/src/app.ts";
import { loadConfig } from "../../apps/api/src/config.ts";
import { connect } from "../../apps/api/src/db.ts";
import { createUser } from "../../apps/api/src/services/auth.ts";

export const PASSWORD = "Correct-Horse-9";
export async function start(origin = "http://localhost:5180", extra: Record<string, string> = {}) {
  let systemBinary: string | undefined;
  try { systemBinary = execSync("command -v mongod", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || undefined; } catch { /* downloaded instead */ }
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: systemBinary ? { systemBinary } : {} });
  const dir = await mkdtemp(path.join(tmpdir(), "utilitytech-"));
  const config = loadConfig({ NODE_ENV: "test", MONGODB_URI: mongo.getUri("test"), JWT_SECRET: "t".repeat(64), APP_ORIGIN: origin, UPLOAD_DIR: dir, ...extra });
  await connect(config.MONGODB_URI);
  const app = createApp(config);
  const cookies = {} as Record<Role, string>;
  for (const role of ROLES) {
    await createUser({ username: role, name: role, role, password: PASSWORD });
    cookies[role] = await login(app, role);
  }
  const as = (role: Role) => {
    const send = (method: "get" | "post" | "patch" | "delete") => (url: string) => request(app)[method](`/api${url}`).set("Cookie", cookies[role]).set("X-Requested-With", "utilitytech");
    return { get: send("get"), post: send("post"), patch: send("patch"), delete: send("delete") };
  };
  return { app, config, as, stop: async () => { await mongoose.disconnect(); await mongo.stop(); await rm(dir, { recursive: true, force: true }); } };
}
export const signIn = (app: any, username: string, password = PASSWORD) => request(app).post("/api/auth/login").set("X-Requested-With", "utilitytech").send({ username, password });
export async function login(app: any, username: string, password = PASSWORD) {
  const res = await signIn(app, username, password);
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return res.headers["set-cookie"]![0]!.split(";")[0]!;
}
type Ctx = Awaited<ReturnType<typeof start>>;
export async function importFile(ctx: Ctx, buf: Buffer, name: string) {
  const admin = ctx.as("administrator");
  const up = await admin.post("/imports/upload").attach("file", buf, name);
  if (up.status !== 201) throw new Error(JSON.stringify(up.body));
  const check = await admin.post(`/imports/${up.body._id}/validate`).send({});
  if (check.status !== 200) throw new Error(JSON.stringify(check.body));
  return check.body;
}
