import assert from "node:assert/strict";

/** Inspect the wire link independently, including the untouched mobile destination. */
export function assertActionNavigation(action: { title: string; actionURL: string }, title: string,
  target: string, mode: "browser" | "sidebar" | "window" | "workspace") {
  assert.equal(action.title, title);
  const link = new URL(action.actionURL);
  assert.equal(link.protocol, "dingtalk:");
  assert.equal(link.hostname, "dingtalkclient");
  assert.equal(link.pathname, "/action/open_platform_link");
  const pc = new URL(link.searchParams.get("pcLink")!);
  const mobile = new URL(link.searchParams.get("mobileLink")!);
  for (const page of [pc, mobile]) {
    assert.equal(page.protocol, "dingtalk:");
    assert.equal(page.hostname, "dingtalkclient");
    assert.equal(page.pathname, "/page/link");
  }
  assert.deepEqual([...mobile.searchParams], [["url", target]]);
  const expected = new URL(target);
  if (mode === "workspace") expected.searchParams.set("ddtab", "true");
  assert.equal(new URL(pc.searchParams.get("url")!).href, expected.href);
  assert.equal(pc.searchParams.get("pc_slide"), mode === "browser" ? "false" : mode === "sidebar" ? "true" : null);
  assert.equal(pc.searchParams.get("popup_wnd"), mode === "window" ? "true" : null);
  if (mode === "window") {
    assert.equal(pc.searchParams.get("width"), "1400");
    assert.equal(pc.searchParams.get("height"), "800");
    assert.equal(pc.searchParams.get("title"), title);
  }
  return { pc, mobile };
}
