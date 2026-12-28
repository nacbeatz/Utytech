import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const file = path.join(root, ".env");
if (existsSync(file)) { console.log(".env already exists; left unchanged"); process.exit(0); }
const text = readFileSync(path.join(root, ".env.example"), "utf8")
  .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${randomBytes(48).toString("base64url")}`)
  .replace(/^UPLOAD_DIR=.*$/m, `UPLOAD_DIR=${path.join(root, "uploads")}`);
writeFileSync(file, text, { mode: 0o600 });
console.log("Created .env with a new random JWT secret");
