import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { THEMES, resolveTheme } from "../../src/management-ui/themes.js";

describe("management theme preferences", () => {
  it("offers two light and two dark palettes with stable, short names", () => {
    assert.equal(THEMES.filter(theme => theme.mode === "light").length, 2);
    assert.equal(THEMES.filter(theme => theme.mode === "dark").length, 2);
    for (const theme of THEMES) {
      assert.equal(Array.from(theme.name).length, 4);
      assert.equal(resolveTheme(theme.id), theme);
    }
  });

  it("keeps old light preferences light and recovers missing or invalid preferences", () => {
    for (let index = 0; index < 12; index++) assert.equal(resolveTheme(String(index)).mode, "light");
    assert.equal(resolveTheme("5").id, "paper");
    for (const invalid of [null, "", "unknown", "NaN", "-1", "99"]) assert.equal(resolveTheme(invalid).id, "blueprint");
  });
});
