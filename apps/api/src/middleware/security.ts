import type { Request, RequestHandler, Response } from "express";
import rateLimit, { type Store } from "express-rate-limit";
import { SignJWT, jwtVerify } from "jose";
import type { ZodType, z } from "zod";
import { can, type Permission, type Role } from "@utilitytech/shared/types";
import type { Config } from "../config.ts";
import { RateLimitHit, User } from "../models/index.ts";
import type { Actor } from "../services/audit.ts";
import { HttpError } from "./errors.ts";

export interface SessionUser { id: string; name: string; username: string; role: Role }
declare global { namespace Express { interface Request { user?: SessionUser } } }
export const COOKIE = "ut_session";
const key = (c: Config) => new TextEncoder().encode(c.JWT_SECRET);
const cookieFlags = (c: Config) => ({ httpOnly: true, secure: c.secureCookies, sameSite: "strict" as const, path: "/" });

export async function setAuthCookie(c: Config, res: Response, user: { _id: unknown; tokenVersion: number }) {
  const token = await new SignJWT({ v: user.tokenVersion }).setProtectedHeader({ alg: "HS256" }).setSubject(String(user._id)).setIssuer("utilitytech").setAudience("utilitytech").setIssuedAt().setExpirationTime(`${c.sessionHours}h`).sign(key(c));
  res.cookie(COOKIE, token, { ...cookieFlags(c), maxAge: c.sessionHours * 3600_000 });
}
export const clearAuthCookie = (c: Config, res: Response) => res.clearCookie(COOKIE, cookieFlags(c));

/** Role, active flag and token version come from the database on every request, never from the token. */
export const authenticate = (c: Config): RequestHandler => async (req, _res, next) => {
  const token = req.cookies?.[COOKIE];
  if (typeof token !== "string") throw new HttpError(401, "unauthenticated", "Sign in to continue");
  const claims = await jwtVerify(token, key(c), { algorithms: ["HS256"], issuer: "utilitytech", audience: "utilitytech" }).then((r) => r.payload).catch(() => null);
  const user = claims?.sub && /^[a-f0-9]{24}$/.test(claims.sub) ? await User.findById(claims.sub).lean() : null;
  if (!user || !user.active || user.tokenVersion !== claims!.v) throw new HttpError(401, "unauthenticated", "Your session has ended. Sign in again.");
  req.user = { id: String(user._id), name: user.name, username: user.username, role: user.role as Role };
  next();
};
export const allow = (permission: Permission): RequestHandler => (req, _res, next) => {
  if (!can(req.user?.role, permission)) throw new HttpError(403, "forbidden", "Your role does not allow this action");
  next();
};
export const actor = (req: Request): Actor => ({ id: req.user!.id, name: req.user!.name, ip: req.ip ?? null });

/** Cookie sessions need CSRF protection: SameSite=Strict, plus an exact Origin and a header a foreign form cannot send. */
export const csrf = (c: Config): RequestHandler => (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if ((req.headers.origin && req.headers.origin !== c.APP_ORIGIN) || req.headers["x-requested-with"] !== "utilitytech") throw new HttpError(403, "bad_origin", "The request did not come from UtilityTech");
  next();
};

export const parse = <T extends ZodType>(schema: T, value: unknown): z.output<T> => schema.parse(value ?? {});

/** Counters live in MongoDB so limits hold across restarts and instances. */
class MongoStore implements Store {
  windowMs = 60_000;
  prefix: string;
  constructor(prefix: string) { this.prefix = prefix; }
  init(o: { windowMs: number }) { this.windowMs = o.windowMs; }
  async increment(k: string) {
    const now = new Date(), fresh = new Date(now.getTime() + this.windowMs), live = { $gt: ["$resetAt", now] };
    const run = () => RateLimitHit.findOneAndUpdate({ _id: `${this.prefix}:${k}` }, [{ $set: { hits: { $cond: [live, { $add: ["$hits", 1] }, 1] }, resetAt: { $cond: [live, "$resetAt", fresh] } } }], { upsert: true, returnDocument: "after", updatePipeline: true }).lean();
    const d = await run().catch((e) => { if (e?.code === 11000) return run(); throw e; });
    return { totalHits: d!.hits!, resetTime: d!.resetAt! };
  }
  async decrement(k: string) { await RateLimitHit.updateOne({ _id: `${this.prefix}:${k}` }, { $inc: { hits: -1 } }); }
  async resetKey(k: string) { await RateLimitHit.deleteOne({ _id: `${this.prefix}:${k}` }); }
}
export const limiter = (name: string, windowMs: number, limit: number, extra: object = {}) => rateLimit({
  windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false, store: new MongoStore(name), ...extra,
  handler: (_req, res) => void res.status(429).json({ error: { code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." } }),
});
