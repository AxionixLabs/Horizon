import assert from "node:assert/strict";
import { it } from "node:test";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";

it("reads arbitrary project names from optional initialization configuration without hardcoded project entries", () => {
  assert.equal(loadReleaseTestingConfig({}).initialGalaxyProjectUrls, undefined);
  assert.deepEqual(loadReleaseTestingConfig({ GALAXY_PROJECT_LINKS_JSON: '{" My New Tool ":"http://192.168.1.8/","另一个项目":"https://docs.example.test/"}' }).initialGalaxyProjectUrls,
    { "my new tool": "http://192.168.1.8/", "另一个项目": "https://docs.example.test/" });
  for (const value of ["invalid", "[]", "null", '{"tool":"javascript:alert(1)"}', '{"tool":"https://user:password@example.test/"}', '{" ":"https://example.test/"}']) {
    assert.throws(() => loadReleaseTestingConfig({ GALAXY_PROJECT_LINKS_JSON: value }), /^Error: GALAXY_PROJECT_LINKS_JSON must map project names to valid HTTP\(S\) URLs$/);
  }
});
