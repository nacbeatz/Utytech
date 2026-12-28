// Local MongoDB as a one-node replica set (transactions need one), bound to localhost, data in .data/db.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const { MongoClient } = createRequire(import.meta.resolve("mongoose"))("mongodb");
const dir = path.resolve(import.meta.dirname, "../.data/db");
mkdirSync(dir, { recursive: true });
const db = spawn("mongod", ["--dbpath", dir, "--port", "27027", "--bind_ip", "127.0.0.1", "--replSet", "rs0", "--quiet"], { stdio: ["ignore", "ignore", "inherit"] });
db.on("error", () => { console.error("mongod was not found. Install MongoDB 7+ or use docker compose."); process.exit(1); });
db.on("exit", (c) => process.exit(c ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => db.kill("SIGTERM"));
const client = new MongoClient("mongodb://127.0.0.1:27027/?directConnection=true", { serverSelectionTimeoutMS: 20000 });
await client.connect();
await client.db("admin").command({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27027" }] } }).catch((e) => { if (e.codeName !== "AlreadyInitialized") throw e; });
await client.close();
console.log("MongoDB ready on 127.0.0.1:27027");
