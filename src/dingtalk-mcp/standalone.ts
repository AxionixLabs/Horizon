import { RelayRuntime } from "../core/runtime.js";
import { createRelayHttpServer } from "../server.js";
import { loadDingTalkMcpStandaloneConfig } from "./config.js";
import { createDingTalkMcpSessionModule } from "./module.js";
import { PostgresDatabase } from "../storage/database.js";
import { createStorageModule } from "../storage/module.js";
import { PostgresSecurityRepository } from "../security/repository.js";
import { SecurityService } from "../security/service.js";
import { createSecurityModule } from "../security/module.js";
import { loadAuthConfig } from "../security/auth-config.js";

const config = loadDingTalkMcpStandaloneConfig();
const application = new RelayRuntime();
const database = new PostgresDatabase(config.databaseUrl);
const security = new SecurityService(loadAuthConfig(), new PostgresSecurityRepository(database));
application.register(createStorageModule(database));
application.register(createSecurityModule(security)).setAuthenticator(security);
application.register(createDingTalkMcpSessionModule(config.session));
await application.initialize();
const server = createRelayHttpServer({ access: { trustedWebhookIps: [] },
  notificationQueue: { driver: "inline" } }, application);
server.listen(config.port, config.host, () => {
  console.log(`DingTalk MCP address service listening on http://${config.host}:${config.port}`);
});
let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  const closed = new Promise<void>(done => server.close(() => done()));
  await application.dispose();
  await closed;
}
process.once("SIGINT", () => { void stop(); });
process.once("SIGTERM", () => { void stop(); });
