import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { legacyWorkbench } from "./build/legacy-workbench.js";

export default defineConfig({
  root: "frontend",
  base: "/management/",
  plugins: [react(), {
    name: "relayhub-legacy-workbench",
    resolveId(id) { if (id.startsWith("virtual:workbench")) return `\0${id}`; },
    load(id) {
      if (!id.startsWith("\0virtual:workbench")) return;
      const assets = legacyWorkbench();
      if (id.endsWith(".css")) return assets.styles;
      return `export const markup = ${JSON.stringify(assets.markup)};\nexport const overlays = ${JSON.stringify(assets.overlays)};\n${assets.script}`;
    },
  }],
  build: { outDir: "../dist/frontend", emptyOutDir: true, manifest: true },
});
