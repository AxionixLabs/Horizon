import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const source = fileURLToPath(new URL("../../frontend/features/task-header/galaxy/", import.meta.url));
const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(path.join(directory, entry.name)) : [path.join(directory, entry.name)])
  .filter(file => /\.(ts|tsx|css)$/.test(file));

test("galaxy imports and assets resolve without the playground or bundled project logos", () => {
  for (const file of files(source)) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /\.artifacts|app-logos|app-projects/);
    for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*|import\s*|new URL\(\s*)["']([^"']+)["']/g)) {
      const spec = match[1]!;
      if (!spec.startsWith(".")) continue;
      const target = path.resolve(path.dirname(file), spec);
      assert.ok([target, target.replace(/\.js$/, ".ts"), target.replace(/\.js$/, ".tsx")].some(existsSync), `${file}: ${spec}`);
      const owner = path.relative(source, file).replaceAll("\\", "/");
      const dependency = path.relative(source, target).replaceAll("\\", "/");
      if (dependency.startsWith("../")) assert.equal(dependency, "../contracts.js", "only display contracts cross the scene boundary");
      if (owner.startsWith("math/")) assert.doesNotMatch(dependency, /^(render|runtime|ui|effects)\//, `${owner} reverses geometry dependency`);
    }
  }
});
