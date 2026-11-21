import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createManagementUiModule, MANAGEMENT_CSP } from "../../src/management-ui/module.js";
import { legacyWorkbench } from "../../build/legacy-workbench.js";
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
    for (const path of ["/management/assets/../index.html", "/management/assets/%2e%2e%2f.env", "/management/assets/.env", "/management/assets/index.js.map", "/management/.vite/manifest.json"]) assert.equal(app.http.resolve("GET", path), undefined);
    await app.dispose();
    assert.equal(app.http.resolve("GET", "/management"), undefined);
  } finally { await app.dispose(); await rm(directory, { recursive: true, force: true }); }
});

it("maps old management links and exposes only implemented modules", () => {
  assert.equal(resolvePage({ hash: "", search: "" }), "home");
  assert.equal(resolvePage({ hash: "", search: "?view=settings" }), "settings");
  assert.equal(resolvePage({ hash: "#home", search: "?view=settings" }), "home");
  for (const hash of ["#tasks", "#overview", "#execution", "#evidence", "#projects"]) assert.equal(resolvePage({ hash, search: "" }), "tasks");
  assert.equal(resolvePage({ hash: "#settings", search: "" }), "settings");
  assert.equal(new Set(modules.map(module => module.id)).size, modules.length);
  assert.ok(modules.every(module => module.href && module.description));
});

it("compiles the legacy business view without shell ownership, runtime data or eval", () => {
  const assets = legacyWorkbench();
  assert.match(assets.overlays, /id="evidence-modal"/);
  assert.match(assets.markup, /id="settings-workspace"/);
  assert.match(assets.styles, /scrollbar-gutter/);
  assert.match(assets.script, /const initial = initialBoard/);
  assert.match(assets.script, /const initial=initialBoard/);
  assert.match(assets.script, /const request = services.request/);
  assert.match(assets.script, /services.loadBoard/);
  assert.match(assets.script, /const showNotice = services.notify; const askConfirm = services.confirm/);
  assert.doesNotMatch(assets.overlays, /id="notice"|id="confirm"/);
  assert.doesNotMatch(assets.overlays, /id="candidate-form"|id="modal"/);
  assert.doesNotMatch(assets.script, /createTaskPersonnelPicker|candidate-form|new-candidate|fillProjects/);
  assert.doesNotMatch(assets.styles, /#modal\b|\.personnel-menu\b/);
  assert.doesNotMatch(assets.script, /__noticeTimer|confirmReturnFocus|closeNotice/);
  assert.doesNotMatch(assets.styles, /\.notice\b|\.confirm-dialog\b/);
  assert.doesNotMatch(assets.markup, /<script|<aside class="sidebar"|id="theme-panel"/);
  assert.doesNotMatch(assets.markup, /id="thread-grid"|id="project-filter"/);
  assert.doesNotMatch(assets.script, /const appShell =|const renderThemes =|const beijingDateFormatter|const renderThreads =|const wireTaskDrag =|\beval\(|new Function|await fetch\(/);
});
