import { defineConfig } from "@playwright/test";
/** The test copy has its own address, so the real app on localhost:5180 stays up. 127.0.0.1 also keeps its cookies apart: browsers share cookies between ports of one host. */
const WEB = "http://127.0.0.1:5181", OUT = "../../node_modules/.cache/utilitytech-e2e";
export default defineConfig({
  testDir: "tests/e2e", timeout: 30_000, fullyParallel: true, workers: 3, reporter: "list",
  use: { baseURL: WEB, channel: process.env.PW_CHANNEL },
  webServer: [
    { command: "npx tsx tests/e2e/server.ts", url: "http://127.0.0.1:4199/api/health", env: { NODE_ENV: "test" }, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
    { command: `npx vite build --outDir ${OUT} --emptyOutDir --logLevel error && npx vite preview --outDir ${OUT} --host 127.0.0.1 --port 5181 --strictPort`, cwd: "apps/web", url: WEB, env: { UT_API: "http://127.0.0.1:4199" }, reuseExistingServer: false, timeout: 120_000 },
  ],
});
