import mongoose from "mongoose";
import type { FileStore } from "./files.ts";
import { databaseStore, NAME } from "./files.ts";

type Db = mongoose.mongo.Db;
/** Counters of the login limits, and accounts: only the chosen administrator goes along. */
const SKIP = new Set(["rateLimitHits", "users"]);
const own = async (db: Db) => (await db.listCollections({ type: "collection" }, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system."));

/** Copies all records and files to an empty database. The source is only read. If a step fails, the target is emptied again. */
export async function moveData(from: Db, to: Db, files: { names: string[]; read: FileStore["read"] }, account: { username: string; newUsername: string }) {
  for (const n of await own(to)) if (n !== "rateLimitHits" && await to.collection(n).findOne({}, { projection: { _id: 1 } })) throw new Error(`The online database already holds records (${n}). Nothing was copied.`);
  const admin = await from.collection("users").findOne({ username: account.username, role: "administrator", active: true });
  if (!admin) throw new Error(`There is no active administrator "${account.username}". Nothing was copied.`);
  const names = (await own(from)).filter((n) => !SKIP.has(n) && !n.startsWith("files.")), counts: Record<string, number> = {}, store = databaseStore(() => to);
  try {
    for (const n of names) {
      let batch: mongoose.mongo.Document[] = []; counts[n] = 0;
      const flush = async () => { if (batch.length) { await to.collection(n).insertMany(batch); counts[n]! += batch.length; batch = []; } };
      for await (const d of from.collection(n).find({})) { batch.push(d); if (batch.length === 500) await flush(); }
      await flush();
      const there = await to.collection(n).countDocuments(); if (there !== counts[n]) throw new Error(`${n}: ${counts[n]} records read, ${there} arrived`);
    }
    for (const f of files.names.filter((x) => NAME.test(x))) { const buf = await files.read(f); await store.put(f, buf); if (!(await store.read(f)).equals(buf)) throw new Error(`File ${f} did not arrive intact`); counts.files = (counts.files ?? 0) + 1; }
    // Sessions on the old address end; the password stays the same.
    await to.collection("users").insertOne({ ...admin, username: account.newUsername, tokenVersion: (admin.tokenVersion ?? 0) + 1, failedLogins: 0, lockedUntil: null }); counts.users = 1;
  } catch (e) { for (const n of [...names, "users", "files.files", "files.chunks"]) await to.collection(n).deleteMany({}).catch(() => {}); throw e; }
  return counts;
}
