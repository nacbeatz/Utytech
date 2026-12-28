import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROLES } from "@utilitytech/shared/types";
import { loadConfig } from "../config.ts";
import { connect } from "../db.ts";
import { User } from "../models/index.ts";
import { createUser, setPassword } from "../services/auth.ts";

/** One local test account per role, with random passwords written to a git-ignored, owner-only file. */
const config = loadConfig();
if (config.NODE_ENV === "production") throw new Error("seed:dev refuses to run in production");
await connect(config.MONGODB_URI);
const out: Record<string, { username: string; password: string }> = {};
for (const role of ROLES) {
  const username: string = role, password = `Ut1-${randomBytes(12).toString("base64url")}`;
  const existing = await User.findOne({ username }).lean();
  if (existing) await setPassword(String(existing._id), password); else await createUser({ username, name: `Test ${role}`, role, password });
  out[role] = { username, password };
}
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../.dev-credentials.json");
writeFileSync(file, JSON.stringify(out, null, 2), { mode: 0o600 });
console.log(`Test accounts written to ${file}`); await mongoose.disconnect();
