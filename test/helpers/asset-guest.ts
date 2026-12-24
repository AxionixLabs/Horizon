import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { createPhoneLoanModule } from "../../src/phone-loans/module.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";
import { createDeviceAssetsModule } from "../../src/device-assets/module.js";
import { DeviceAssetService } from "../../src/device-assets/service.js";
import { DeviceAssetClientService } from "../../src/device-assets/client-service.js";
import { InMemoryDeviceAssetClientSettingsRepository } from "../../src/device-assets/client-repository.js";
import { InMemoryDeviceSerialRepository } from "../../src/device-assets/repository.js";
import { listenForBrowser } from "./browser-server.js";

export async function startGuestFixture() {
  const directory = new InMemoryReleaseTestingRepository();
  const now = new Date().toISOString();
  await directory.savePersonnel([{ id: "tester", name: "资产测试员", userId: "test-user", enabled: true,
    jobNumber: "private", department: "private", createdAt: now, updatedAt: now }]);
  const security = new SecurityService(loadAuthConfig({ AUTH_COOKIE_NAME: "asset_guest_test" }), undefined, () => directory.listPersonnel());
  const templates = new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository());
  const serials = new InMemoryDeviceSerialRepository();
  const loans = new PhoneLoanService(new InMemoryPhoneLoanRepository(), templates, undefined, { notificationsEnabled: false }, serials);
  const available = await loans.create({ model: "Guest Phone A" }, "fixture");
  const borrowed = await loans.create({ model: "Guest Phone B" }, "fixture");
  await loans.borrow(borrowed.id, { version: borrowed.version, userId: "test-user", borrowType: "internal" }, "fixture");
  const app = createRelayApplication([
    createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(directory),
    createPhoneLoanModule(loans, templates, directory),
    createDeviceAssetsModule(new DeviceAssetService(loans, serials, () => directory.listPersonnel()),
      new DeviceAssetClientService(new InMemoryDeviceAssetClientSettingsRepository()),
      async () => [{ account: "asset-client", realname: "白名单测试员" }]),
  ]).setAuthenticator(security);
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  return { base, available, security, async close() {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await app.dispose();
  } };
}
