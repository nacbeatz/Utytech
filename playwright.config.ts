import path from "node:path";
import { defineConfig } from "@playwright/test";
/** The test copy has its own address, so the real app on localhost:5180 stays up. 127.0.0.1 also keeps its cookies apart: browsers share cookies between ports of one host. */
const WEB = "http://127.0.0.1:5181", OUT = path.resolve("node_modules/.cache/utilitytech-e2e");
export default defineConfig({
  // SLOW=1 gives a busy computer more time. The checks stay the same.
  testDir: "tests/e2e", timeout: process.env.SLOW ? 120_000 : 30_000, expect: { timeout: process.env.SLOW ? 30_000 : 5_000 }, fullyParallel: true, workers: 3, reporter: "list",
  use: { baseURL: WEB, channel: process.env.PW_CHANNEL },
  webServer: { command: `npx vite build apps/web --outDir ${OUT} --emptyOutDir --logLevel error && npx tsx tests/e2e/server.ts`, url: `${WEB}/api/health`, env: { NODE_ENV: "test", WEB_DIR: OUT }, reuseExistingServer: false, timeout: 120_000, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
});
