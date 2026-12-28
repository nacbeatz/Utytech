import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { host: "localhost", port: 5180, strictPort: true, proxy: { "/api": process.env.UT_API ?? "http://127.0.0.1:4100" } },
  build: { sourcemap: false, chunkSizeWarningLimit: 900 },
});
