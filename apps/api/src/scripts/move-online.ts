import mongoose from "mongoose";
import { readdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { createUserSchema } from "@utilitytech/shared/schemas";
import { loadConfig } from "../config.ts";
import { diskStore } from "../services/files.ts";
import { moveData } from "../services/move.ts";

/** Copies the records and files on this computer to an empty online database. Reads its address from ONLINE_MONGODB_URI in .env.online, which never goes to GitHub. */
const stop = (m: string): never => { console.error(m); process.exit(1); };
const config = loadConfig(), uri = process.env.ONLINE_MONGODB_URI ?? "";
if (!/^mongodb(\+srv)?:\/\//.test(uri)) stop("Put ONLINE_MONGODB_URI=mongodb+srv://... in the file .env.online first.");
if (/<[^>]*>/.test(uri)) stop("The address in .env.online still has a placeholder such as <db_password>.");
if (!/^mongodb(\+srv)?:\/\/[^/]+\/[\w-]+/.test(uri)) stop('The address needs a database name: ".mongodb.net/utilitytech?..."');
const target = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
await target.connect().catch((e) => stop(`The online database cannot be reached (${e.name}). Check the user, the password and "Network Access" in Atlas.`));
await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 8000, autoIndex: false, autoCreate: false });
const from = mongoose.connection.db!, to = target.db(), dir = config.UPLOAD_DIR ?? stop("UPLOAD_DIR is not set."), names = await readdir(dir);
const rl = createInterface({ input: process.stdin, output: process.stdout }), ask = (q: string) => new Promise<string>((done) => rl.question(q, done));
console.log(`From this computer, database "${from.databaseName}", with ${names.length} files.\nTo ${target.options.srvHost ?? target.options.hosts.join(", ")}, database "${to.databaseName}".\nOf the accounts only your administrator goes along, with the same password.`);
const username = (await ask('Your username here [administrator]: ')).trim() || "administrator";
const wanted = createUserSchema.shape.username.safeParse(await ask('Username to use online (not "administrator", people will guess that one): ')), sure = await ask('Type "move" to start: '); rl.close();
if (!wanted.success || wanted.data === "administrator") stop("Choose another username. Nothing was copied.");
if (sure.trim() !== "move") stop("Nothing was copied.");
const counts = await moveData(from, to, { names, read: diskStore(dir).read }, { username, newUsername: wanted.data! }).catch((e) => stop(e.message));
console.table(counts); console.log("Everything arrived. Sign in online with your new username and your current password.");
await mongoose.disconnect(); await target.close();
