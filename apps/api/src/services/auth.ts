import argon2 from "argon2";
import { User } from "../models/index.ts";
import { HttpError, notFound } from "../middleware/errors.ts";
import { audit } from "./audit.ts";
import { passwordSchema, usernameSchema } from "@utilitytech/shared/schemas";
import type { Role } from "@utilitytech/shared/types";

export const hashPassword = (p: string) => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
let decoy: Promise<string> | null = null;
const LOCK_AFTER = 5;

/** Same answer and similar timing whether the account is unknown, locked, disabled or the password is wrong. */
export async function verifyLogin(username: string, password: string) {
  const user = await User.findOne({ username: String(username) }).select("+passwordHash +failedLogins +lockedUntil");
  const ok = await argon2.verify(user?.passwordHash ?? await (decoy ??= hashPassword("decoy-password-never-used")), password);
  const locked = !!user?.lockedUntil && user.lockedUntil > new Date();
  if (user && !ok && !locked) {
    const after = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedLogins: 1 } }, { returnDocument: "after" }).select("+failedLogins").lean();
    const n = after!.failedLogins;
    if (n >= LOCK_AFTER) await User.updateOne({ _id: user._id }, { lockedUntil: new Date(Date.now() + Math.min(60, 2 ** (n - LOCK_AFTER)) * 60_000) });
  }
  if (!user || !ok || locked || !user.active) throw new HttpError(401, "invalid_credentials", "Username or password is incorrect");
  await User.updateOne({ _id: user._id }, { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() });
  return user;
}

export async function setPassword(userId: string, password: string) {
  const user = await User.findByIdAndUpdate(userId, { passwordHash: await hashPassword(password), $inc: { tokenVersion: 1 }, failedLogins: 0, lockedUntil: null }, { returnDocument: "after" });
  if (!user) throw notFound("User");
  return user;
}
/** For someone at a terminal who holds the database address. Ends every session of the account and leaves a line in the change log. */
export async function resetPassword(username: string, password: string) {
  const name = usernameSchema.parse(username), next = passwordSchema.parse(password);
  const user = await User.findOne({ username: name, active: true }).lean();
  if (!user) throw notFound(`An active account "${name}"`);
  await setPassword(String(user._id), next);
  await audit(null, { action: "user.password_reset_terminal", entity: "user", entityId: user._id });
}
export async function createUser(u: { username: string; name: string; role: Role; password: string }) {
  const user = await User.create({ username: u.username, name: u.name, role: u.role, passwordHash: await hashPassword(u.password) });
  return publicUser(user);
}
export const publicUser = (u: any) => ({ _id: String(u._id), username: u.username, name: u.name, role: u.role, active: u.active, lastLoginAt: u.lastLoginAt ?? null });
