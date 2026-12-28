import mongoose from "mongoose";
import { createInterface } from "node:readline";
import { createUserSchema } from "@utilitytech/shared/schemas";
import { loadConfig } from "../config.ts";
import { connect } from "../db.ts";
import { createUser } from "../services/auth.ts";
import { audit } from "../services/audit.ts";

/** Creates an administrator from a terminal. The password is read from stdin and never echoed to logs. */
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q: string) => new Promise<string>((done) => rl.question(q, done));
const username = await ask("Username: "), name = await ask("Name: "), password = await ask("Password (min. 12 characters, visible while typing): ");
rl.close();
const input = createUserSchema.safeParse({ username, name, password, role: "administrator" });
if (!input.success) { console.error(input.error.issues.map((i) => i.message).join("\n")); process.exit(1); }
await connect(loadConfig().MONGODB_URI);
const u = await createUser(input.data);
await audit({ id: u._id, name: u.name }, { action: "user.bootstrap_admin", entity: "user", entityId: u._id });
console.log("Administrator created."); await mongoose.disconnect();
