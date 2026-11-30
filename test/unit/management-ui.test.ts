import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createManagementUiModule, MANAGEMENT_CSP } from "../../src/management-ui/module.js";
import { modules, resolvePage } from "../../frontend/app/modules.js";

it("serves only built public assets, fails clearly when missing and cleans up routes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "relayhub-frontend-"));
  const app = createRelayApplication([createManagementUiModule(directory)]);
  const request = async (path: string) => app.http.resolve("GET", path)?.handle({ method: "GET", url: new URL(path, "http://localhost"), headers: {}, body: undefined });
  try {
    assert.equal((await request("/management"))?.status, 503);
    await mkdir(join(directory, "assets"));
    await writeFile(join(directory, "index.html"), "<!doctype html><main>RelayHub</main>");
    await writeFile(join(directory, "assets", "index-hash.js"), "export const version=1");
    const page = await request("/management/");
    assert.equal(page?.status, 200);
    assert.equal(page?.contentSecurityPolicy, MANAGEMENT_CSP);
    const script = await request("/management/assets/index-hash.js");
    assert.equal(script?.status, 200);
    assert.equal(script?.headers?.["content-type"], "text/javascript; charset=utf-8");
    assert.match(script?.headers?.["cache-control"] || "", /immutable/);
    const chunks: Uint8Array[] = [];
    for await (const chunk of script?.body as AsyncIterable<Uint8Array>) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), "export const version=1");
    assert.equal((await request("/management/assets/missing.css"))?.status, 404);
    await writeFile(join(directory, "assets", "planet-hash.webp"), Buffer.from("RIFF-test-WEBP"));
    const image = await request("/management/assets/planet-hash.webp");
    assert.equal(image?.status, 200);
    assert.equal(image?.headers?.["content-type"], "image/webp");
    assert.equal(image?.headers?.["x-content-type-options"], "nosniff");
    assert.equal((await request("/management/assets/missing.webp"))?.status, 404);
    for (const file of ["report-document.css", "qa-report.css"]) {
      assert.equal((await request(`/management/${file}`))?.status, 404);
      await writeFile(join(directory, file), "/* report stylesheet */");
      const reportStyle = await request(`/management/${file}`);
      assert.equal(reportStyle?.status, 200);
      assert.equal(reportStyle?.headers?.["content-type"], "text/css; charset=utf-8");
      assert.equal(reportStyle?.headers?.["cache-control"], "no-cache");
    }
    for (const [file, type] of [["release-report.css", "text/css"], ["release-report.js", "text/javascript"]]) {
      assert.equal((await request(`/management/${file}`))?.status, 404);
      await writeFile(join(directory, file!), "/* report resource */");
      const resource = await request(`/management/${file}`);
      assert.equal(resource?.status, 200);
      assert.equal(resource?.headers?.["content-type"], `${type}; charset=utf-8`);
      assert.equal(resource?.headers?.["cache-control"], "no-cache");
    }
    for (const path of ["/management/assets/../index.html", "/management/assets/%2e%2e%2f.env", "/management/assets/.env", "/management/assets/index.js.map", "/management/.vite/manifest.json"]) assert.equal(app.http.resolve("GET", path), undefined);
    await app.dispose();
    assert.equal(app.http.resolve("GET", "/management"), undefined);
  } finally { await app.dispose(); await rm(directory, { recursive: true, force: true }); }
});

it("maps management links to registered pages, including reserved module entries", () => {
  assert.equal(resolvePage({ hash: "", search: "" }), "home");
  assert.equal(resolvePage({ hash: "", search: "?view=settings" }), "settings");
  assert.equal(resolvePage({ hash: "#home", search: "?view=settings" }), "home");
  for (const hash of ["#tasks", "#overview", "#execution", "#evidence", "#projects"]) assert.equal(resolvePage({ hash, search: "" }), "tasks");
  assert.equal(resolvePage({ hash: "#settings", search: "" }), "settings");
  for (const page of ["qa", "reports", "plants", "assets"] as const) assert.equal(resolvePage({ hash: `#${page}?id=example`, search: "" }), page);
  assert.equal(resolvePage({ hash: "#weekly", search: "" }), "home");
  assert.equal(modules.some(module => module.id === "weekly"), false);
  assert.equal(new Set(modules.map(module => module.id)).size, modules.length);
  assert.ok(modules.every(module => module.href && module.description));
});
