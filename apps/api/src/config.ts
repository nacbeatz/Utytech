import { z } from "zod";
import path from "node:path";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//),
  JWT_SECRET: z.string().min(48, "JWT_SECRET must be at least 48 characters"),
  APP_ORIGIN: z.url(),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().default(4100),
  UPLOAD_DIR: z.string().min(1),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export type Config = ReturnType<typeof loadConfig>;
/** Missing or weak settings stop the process: there are no fallback secrets. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ")}`);
  const c = parsed.data;
  const origin = new URL(c.APP_ORIGIN);
  const secureCookies = origin.protocol === "https:";
  if (c.NODE_ENV === "production" && !secureCookies) throw new Error("Invalid configuration: APP_ORIGIN must be https in production");
  return { ...c, APP_ORIGIN: origin.origin, secureCookies, UPLOAD_DIR: path.resolve(c.UPLOAD_DIR), sessionHours: 8, maxUploadBytes: 25 * 1024 * 1024 };
}
