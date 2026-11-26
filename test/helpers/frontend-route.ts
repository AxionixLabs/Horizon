import { readFile } from "node:fs/promises";
import type { Route } from "playwright-core";
import { MANAGEMENT_CSP } from "../../src/management-ui/module.js";

export async function fulfillFrontend(route: Route): Promise<boolean> {
  const path = new URL(route.request().url()).pathname;
  if (path === "/management") {
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("dist/frontend/index.html", "utf8"), headers: { "content-security-policy": MANAGEMENT_CSP } });
    return true;
  }
  if (path === "/management/report-document.css" || path === "/management/qa-report.css" || path === "/management/report-workspace.css") {
    await route.fulfill({ contentType: "text/css", body: await readFile(`dist/frontend/${path.split("/").at(-1)!}`) });
    return true;
  }
  if (path === "/management/release-report.css" || path === "/management/release-report.js") {
    await route.fulfill({ contentType: path.endsWith(".css") ? "text/css" : "text/javascript", body: await readFile(`dist/frontend/${path.split("/").at(-1)!}`) });
    return true;
  }
  const asset = /^\/management\/assets\/([a-zA-Z0-9_-]+\.(js|css|png))$/.exec(path);
  if (asset) {
    await route.fulfill({ contentType: asset[2] === "js" ? "text/javascript" : asset[2] === "css" ? "text/css" : "image/png", body: await readFile(`dist/frontend/assets/${asset[1]}`) });
    return true;
  }
  return false;
}
import { rolePermissions } from "../../src/security/types.js";

/** UI-only fixtures declare an administrator explicitly; production has no anonymous mode. */
export async function fulfillAuthenticatedFrontend(route: Route): Promise<boolean> {
  const path = new URL(route.request().url()).pathname;
  if (path === "/api/v1/auth/me") {
    await route.fulfill({ json: { user: { id: "ui-admin", username: "fixture", displayName: "测试管理员", roles: ["super_admin"] }, permissions: rolePermissions(["super_admin"]), groups: [] } });
    return true;
  }
  if (path === "/api/v1/auth/users") {
    await route.fulfill({ json: [] });
    return true;
  }
  if (path === "/api/v1/auth/groups") {
    await route.fulfill({ json: { groups: [], users: [], permissions: [] } });
    return true;
  }
  return fulfillFrontend(route);
}
