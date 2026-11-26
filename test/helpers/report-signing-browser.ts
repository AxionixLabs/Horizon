import type { Page } from "playwright-core";

export async function holdReportSignature(page: Page): Promise<void> {
  await page.locator("[data-sign-hold]:enabled").focus();
  const submitted = page.waitForRequest(request => request.method() === "POST" && /\/api\/v1\/test-reports\/[^/]+\/sign$/.test(new URL(request.url()).pathname));
  await page.keyboard.down("Space");
  try { await submitted; }
  finally { await page.keyboard.up("Space"); }
}

export async function finishReportSignature(page: Page): Promise<void> {
  await page.locator('.rd-sign-dialog[data-sign-state="done"]').waitFor();
  await page.getByRole("button", { name: "完成签发，关闭确认", exact: true }).click();
  await page.locator(".rd-sign-dialog").waitFor({ state: "hidden" });
}
