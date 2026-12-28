import mongoose from "mongoose";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { ZodError } from "zod";
import { passwordSchema } from "@utilitytech/shared/schemas";
import { databaseAddress } from "../services/address.ts";
import { resetPassword } from "../services/auth.ts";

/** Sets a new password for an account in the online database. The address and the password are typed here, hidden, and never stored. With --clipboard the address comes from the clipboard (macOS). */
const stop = (m: string): never => { console.error(m); process.exit(1); };
let hidden = false;
const output = new Writable({ write(chunk, _enc, done) { if (!hidden) process.stdout.write(chunk); done(); } });
if (!process.stdin.isTTY) stop("Run this in a terminal.");
const rl = createInterface({ input: process.stdin, output, terminal: true });
rl.on("SIGINT", () => stop("\nNothing was changed."));
const ask = (q: string, secret = false) => new Promise<string>((done) => { if (secret) process.stdout.write(q); hidden = secret; rl.question(secret ? "" : q, (a) => { hidden = false; if (secret) process.stdout.write("\n"); done(a.trim()); }); });

const fromClipboard = process.argv.includes("--clipboard");
const uri = databaseAddress(fromClipboard ? execFileSync("/usr/bin/pbpaste", { encoding: "utf8" }) : await ask("Paste the database address once (MONGODB_URI in Render) and press Enter. Nothing appears: ", true)) ?? stop(fromClipboard ? "The clipboard does not hold a complete database address. Copy MONGODB_URI in Render first. Nothing was changed." : "That is not a complete database address. Nothing was changed.");
await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000, autoIndex: false, autoCreate: false }).catch((e) => stop(`The database cannot be reached (${e.name}). Nothing was changed.`));
console.log(`Connected to database "${mongoose.connection.db!.databaseName}".`);
const given = process.argv.find((a) => a.startsWith("--username="))?.slice(11), username = given || await ask("Username: ");
if (given) console.log(`Username: ${given}`);
console.log("Choose a new password: at least 12 characters, with a lowercase letter, an uppercase letter and a digit.");
let password = "";
while (!password) {
  const first = await ask("New password (hidden): ", true), check = passwordSchema.safeParse(first);
  if (!check.success) { console.log(`Not accepted, you typed ${first.length} characters. ${check.error.issues.map((e) => e.message).join(". ")}. Try again.`); continue; }
  if (first === await ask("The same password again (hidden): ", true)) password = first; else console.log("The two passwords differ. Try again.");
}
rl.close();
await resetPassword(username, password).catch((e) => stop(`${e instanceof ZodError ? e.issues.map((i) => i.message).join("\n") : e.message}\nNothing was changed.`));
console.log("The password is changed and earlier sign-ins have ended."); await mongoose.disconnect();
