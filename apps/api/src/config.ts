import { z } from "zod";
import path from "node:path";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//),
  JWT_SECRET: z.string().min(44, "JWT_SECRET must be at least 44 characters"),
  APP_ORIGIN: z.url(),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().default(4100),
  /** Where uploaded files go. "database" suits a host without a lasting disk. */
  FILE_STORE: z.enum(["disk", "database"]).default("disk"),
  UPLOAD_DIR: z.string().min(1).optional(),
  /** Folder with the built web app. Set it when no other web server delivers the pages. */
  WEB_DIR: z.string().min(1).optional(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
}).refine((c) => c.FILE_STORE === "database" || c.UPLOAD_DIR, { path: ["UPLOAD_DIR"], message: "needed when files are stored on disk" });

export type Config = ReturnType<typeof loadConfig>;
/** Missing or weak settings stop the process: there are no fallback secrets. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  // Render sets RENDER_EXTERNAL_URL to the address of the service. An own domain goes in APP_ORIGIN.
  const parsed = schema.safeParse({ ...env, APP_ORIGIN: env.APP_ORIGIN || env.RENDER_EXTERNAL_URL });
  if (!parsed.success) throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ")}`);
  const c = parsed.data;
  const origin = new URL(c.APP_ORIGIN);
  const secureCookies = origin.protocol === "https:";
  if (c.NODE_ENV === "production" && !secureCookies) throw new Error("Invalid configuration: APP_ORIGIN must be https in production");
  return { ...c, APP_ORIGIN: origin.origin, secureCookies, UPLOAD_DIR: c.UPLOAD_DIR && path.resolve(c.UPLOAD_DIR), WEB_DIR: c.WEB_DIR && path.resolve(c.WEB_DIR), sessionHours: 8, maxUploadBytes: 25 * 1024 * 1024 };
}
