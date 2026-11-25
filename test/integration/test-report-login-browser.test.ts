import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { listenForBrowser } from "../helpers/browser-server.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
test("a fresh browser follows the protected HTML report link through real login and returns to that report", { skip: !executablePath }, async () => {
  const reports = new InMemoryTestReportRepository(), tasks = new InMemoryReleaseTestingRepository();
  await reports.saveReport(releaseReport);
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(tasks), createTestReportsModule({ releaseRepository: tasks, repository: reports })]).setAuthenticator(security);
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    const url = `${base}/api/v1/test-reports/${releaseReport.id}/page`;
    await page.goto(url);
    await page.getByLabel("账号", { exact: true }).fill("root");
    await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.waitForURL(url);
    await page.locator(".rd-cover h1").waitFor();
    assert.equal(await page.locator("#app-shell").count(), 0);
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true); // orphaned fixture is read-only
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});
