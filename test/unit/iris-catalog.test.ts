import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { zipSync } from "fflate";
import { ThemeCatalog } from "../../src/deskflow-update/themes.js";
import { ReleaseCatalog } from "../../src/deskflow-update/catalog.js";
import { readThemePackage } from "../../frontend/features/iris/model.js";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

it("reads a compiled Iris theme larger than the old standalone JSON limit", async () => {
  const theme = { format: "iris-theme", schemaVersion: 5, id: "sun", name: "日光", version: "1.0.0", extra: "a".repeat(110000) };
  const data = zipSync({ "compiled/theme.json": new TextEncoder().encode(JSON.stringify(theme)) });
  const file = new File([new Uint8Array(data)], "sun.iristheme");
  assert.deepEqual(await readThemePackage(file), { id: "sun", name: "日光", version: "1.0.0", enabled: true, description: "", size: file.size });
});

it("updates a shared release and checksums together, rejecting stale edits and main ZIP deletion", async t => {
  await mkdir(".artifacts", { recursive: true });
  const root = await mkdtemp(".artifacts/iris-test-");
  t.after(() => rm(root, { recursive: true, force: true }));
  const version = "1.0.0";
  const dir = join(root, version);
  await mkdir(dir);
  const bytes = JSON.stringify({ latestVersion: version, downloadUrl: "Iris.zip", sha256: digest("zip"), size: 3,
    mandatory: false, updateAvailable: true, releaseNotes: ["初版"] });
  await writeFile(join(dir, "Iris.zip"), "zip");
  await writeFile(join(dir, "Version.json"), bytes);
  await writeFile(join(root, "latest.json"), JSON.stringify({ enabled: true, version,
    manifest: version + "/Version.json", metadataSha256: digest(bytes) }));
  const catalog = new ReleaseCatalog(root, "latest");
  const [original] = await catalog.list();
  const form = new FormData();
  form.set("notes", "说明一\n说明二");
  form.set("mandatory", "true");
  form.set("revision", original!.revision);
  form.append("file", new File(["hello"], "notes.txt"));
  const saved = await catalog.save(version, form);
  assert.deepEqual(saved.releaseNotes, ["说明一", "说明二"]);
  assert.equal(saved.mandatory, true);
  const pointer = JSON.parse(await readFile(join(root, "latest.json"), "utf8"));
  assert.equal(pointer.metadataSha256, digest(await readFile(join(dir, "Version.json"))));
  const sums = await readFile(join(dir, "SHA256SUMS.txt"), "utf8");
  assert.ok(sums.includes(digest("hello") + "  notes.txt"));
  await assert.rejects(catalog.save(version, form), /版本已变化/);
  form.delete("file");
  form.set("revision", saved.revision);
  form.set("remove", "Iris.zip");
  await assert.rejects(catalog.save(version, form), /主更新包/);
  form.set("remove", "notes.txt");
  const updated = await catalog.save(version, form);
  assert.deepEqual(updated.files, [{ name: "Iris.zip", size: 3 }]);
  assert.equal((await readFile(join(dir, "SHA256SUMS.txt"), "utf8")).includes("notes.txt"), false);
});

it("keeps the client index in sync with theme edits, replacement, visibility and deletion", async t => {
  await mkdir(".artifacts", { recursive: true });
  const root = await mkdtemp(".artifacts/iris-themes-");
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalog = new ThemeCatalog(root);
  const readIndex = async () => JSON.parse(await readFile(join(root, "index.json"), "utf8")).themes;
  const theme = { id: "sun", name: "日光", description: "", enabled: true };
  const form = new FormData();
  form.set("revision", (await catalog.list()).revision);
  form.set("items", JSON.stringify([theme]));
  for (const version of ["1.0.0", "1.1.0"]) {
    const meta = JSON.stringify({ ...theme, format: "iris-theme", schemaVersion: 5, version });
    const dark = new TextEncoder().encode("<svg></svg>");
    const data = zipSync({ "compiled/theme.json": new TextEncoder().encode(meta),
      "runtime/assets/preview-dark-demo.svg": dark,
      ...(version === "1.1.0" ? { "runtime/assets/preview-light-demo.svg": dark } : {}) });
    form.set("file-sun", new File([new Uint8Array(data)], "sun.iristheme"));
    const saved = await catalog.save(form);
    await assert.rejects(catalog.save(form), /已变化/);
    form.set("revision", saved.revision);
    const [entry] = await readIndex();
    assert.equal(entry.version, version);
    assert.equal(entry.sha256, digest(Buffer.from(data)));
    assert.equal(entry.downloadUrl, "/iris/themes/sun/sun.iristheme");
    assert.match(entry.previewUrls.dark, /^\/iris\/themes\/sun\/preview-dark-/);
    assert.equal(entry.previewUrl, version === "1.0.0" ? entry.previewUrls.dark : entry.previewUrls.light);
    assert.equal(await readFile(join(root, entry.previewUrls.dark.slice("/iris/themes/".length)), "utf8"), "<svg></svg>");
  }
  form.delete("file-sun");
  form.set("items", JSON.stringify([{ ...theme, enabled: false }]));
  form.set("revision", (await catalog.save(form)).revision);
  assert.deepEqual(await readIndex(), []);
  await assert.rejects(readFile(join(root, "sun", "sun.iristheme")), { code: "ENOENT" });
  form.set("items", JSON.stringify([{ ...theme, name: "晨光" }]));
  form.set("revision", (await catalog.save(form)).revision);
  assert.equal((await readIndex())[0].name, "晨光");
  form.set("items", "[]");
  form.set("remove", "sun");
  await catalog.save(form);
  assert.deepEqual(await readIndex(), []);
  assert.deepEqual((await catalog.list()).items, []);
});
