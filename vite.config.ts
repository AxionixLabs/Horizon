import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "frontend",
  base: "/management/",
  plugins: [react()],
  build: { outDir: "../dist/frontend", emptyOutDir: true, manifest: true },
});
