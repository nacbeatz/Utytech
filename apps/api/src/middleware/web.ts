import express, { Router } from "express";
import path from "node:path";

/** The same policy as apps/web/nginx.conf: only our own scripts run, and no other site can frame the app. */
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** Delivers the built web app. Everything under /api stays with the API, and a missing file is a 404, not the start page. */
export function webApp(dir: string) {
  const r = Router();
  r.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) || /^\/api(\/|$)/i.test(req.path)) return next("router");
    res.setHeader("Content-Security-Policy", CSP); next();
  });
  // Files in /assets carry a fingerprint in their name, so they never change.
  r.use(express.static(dir, { index: false, redirect: false, cacheControl: false, setHeaders: (res, file) => void res.setHeader("Cache-Control", file.startsWith(path.join(dir, "assets") + path.sep) ? "public, max-age=31536000, immutable" : "no-cache") }));
  r.use((req, res, next) => { if (req.path.includes("/.") || (path.extname(req.path) && !req.path.startsWith("/equipment/"))) return next("router"); res.setHeader("Cache-Control", "no-cache"); res.sendFile("index.html", { root: dir, cacheControl: false }); });
  return r;
}
