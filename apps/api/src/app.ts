import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import type { Config } from "./config.ts";
import { errorHandler, unknownRoute } from "./middleware/errors.ts";
import { csrf } from "./middleware/security.ts";
import { apiRoutes } from "./routes/index.ts";
import { openStore } from "./services/files.ts";
import { webApp } from "./middleware/web.ts";
import { logger } from "./services/logger.ts";

export function createApp(config: Config) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY_HOPS);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, strictTransportSecurity: config.secureCookies }));
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const started = Date.now();
    // Path only: query strings can carry search text and are not logged.
    res.on("finish", () => logger.info({ method: req.method, path: req.originalUrl.split("?")[0], status: res.statusCode, ms: Date.now() - started, userId: req.user?.id }, "request"));
    next();
  });
  app.get("/api/health", (_req, res) => void res.json({ ok: true }));
  // No CORS headers are ever sent: the web app is served from the same origin.
  app.use("/api", csrf(config), express.json({ limit: "200kb" }), cookieParser(), apiRoutes(config, openStore(config)));
  if (config.WEB_DIR) app.use(webApp(config.WEB_DIR));
  app.use(unknownRoute);
  app.use(errorHandler);
  return app;
}
