import { createOvertimeModule } from "../src/overtime/module.js";
import { createAiSettingsModule } from "../src/ai-settings/module.js";
import { AiSettingsService } from "../src/ai-settings/service.js";
import { InMemoryAiSettingsRepository } from "../src/ai-settings/repository.js";
import { IrisSettingsService } from "../src/ai-settings/iris-service.js";
import { IrisKey } from "../src/ai-settings/iris-key.js";
import { IrisLab } from "../src/ai-settings/iris-lab.js";
import { InMemoryLogSubmissionRepository } from "../src/zentao-bugs-events/submission-repository.js";
import { createAiModule } from "../src/ai/module.js";
import { randomBytes } from "node:crypto";
import { MemoryIrisRepository } from "../src/ai-settings/iris-repository.js";
import { loadAiConfig } from "../src/ai/config.js";
import { registerCatalog } from "../src/deskflow-update/catalog-routes.js";
import { loadDeskflowUpdateConfig } from "../src/deskflow-update/config.js";
import { createTaskNotificationModule } from "../src/release-testing/notification-module.js";
import { InMemoryNotificationTaskRepository } from "../src/notifications/repository.js";
import { InMemoryTestReportRepository } from "../src/test-reports/repository.js";
import { SecurityService } from "../src/security/service.js";
import { createSecurityModule } from "../src/security/module.js";
import { loadAuthConfig } from "../src/security/auth-config.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createServer as createViteServer } from "vite";
import { createRelayApplication } from "../src/application.js";
import { createRelayServer } from "../src/server.js";
import { createReleaseTestingModule } from "../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../src/release-testing/repository.js";
import type { WorkflowBoard } from "../src/release-testing/types.js";

// Isolated UI development: one HTTP listener, no .env, schedules or notifications.
const repository = new InMemoryReleaseTestingRepository();
const snapshotPath = process.argv.find(value => value.startsWith("--snapshot="))?.slice("--snapshot=".length);
if (snapshotPath) {
  const board = JSON.parse(await readFile(snapshotPath, "utf8")) as WorkflowBoard;
  await repository.saveTargets(board.targets);
  for (const project of board.projects) await repository.saveProject(project);
  for (const candidate of board.candidates) await repository.saveCandidate(candidate);
  await repository.savePersonnel(board.personnel || []);
}
const security = new SecurityService(loadAuthConfig(), undefined, () => repository.listPersonnel());
const ai = loadAiConfig({});
const iris = new IrisSettingsService(new MemoryIrisRepository(), ai, () => repository.listProjects(), new IrisKey(randomBytes(32)));
const app = createRelayApplication([
  createAiSettingsModule(new AiSettingsService(new InMemoryAiSettingsRepository(), []), iris,
    new IrisLab(iris, createAiModule({ ai }).service, ai, new InMemoryLogSubmissionRepository())),
  createSecurityModule(security), createOvertimeModule(), createReleaseTestingModule(repository),
  createTaskNotificationModule(repository, new InMemoryNotificationTaskRepository(), { enabled: false }, new InMemoryTestReportRepository()),
  { name: "iris-preview", register: ({ http }) => registerCatalog(http, ".artifacts/iris-preview/releases", loadDeskflowUpdateConfig({}), true) },
]).setAuthenticator(security);
await app.initialize();
const backend = createRelayServer({ host: "127.0.0.1", port: 8787, dingTalkAccessToken: "", dingTalkSecret: "", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "ui-preview", redisUrl: "redis://127.0.0.1", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://unused" },
}, app);
const server = createServer();
const vite = await createViteServer({ server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
server.on("request", (request, response) => {
  const path = new URL(request.url || "/", "http://localhost").pathname;
  if (path.startsWith("/api/") || path === "/health") { backend.emit("request", request, response); return; }
  if (path === "/management" || path === "/management/") {
    void readFile("frontend/index.html", "utf8").then(html => vite.transformIndexHtml(request.url!, html)).then(html => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(html);
    }).catch(() => { response.writeHead(500); response.end("Frontend development build failed"); });
    return;
  }
  vite.middlewares(request, response, () => { response.writeHead(404); response.end("Not available in isolated UI preview"); });
});
server.listen(8787, "127.0.0.1", () => console.log("Management UI: http://127.0.0.1:8787/management (isolated memory data, hot reload)"));
let stopping = false;
async function close() {
  if (stopping) return;
  stopping = true;
  await vite.close();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await app.dispose();
}
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
