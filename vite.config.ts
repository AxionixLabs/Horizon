import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  root: "frontend",
  base: "/management/",
  plugins: [react()],
  build: {
    outDir: "../dist/frontend", emptyOutDir: true, manifest: true,
    rolldownOptions: {
      input: { main: resolve("frontend/index.html"), "release-report": resolve("frontend/features/reports/report-standalone.ts") },
      output: {
        entryFileNames: chunk => chunk.name === "release-report" ? "release-report.js" : "assets/[name]-[hash].js",
        assetFileNames: asset => asset.names.includes("release-report.css") ? "release-report.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
});
