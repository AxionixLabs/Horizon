import { RelayRuntime } from "../core/runtime.js";
import { createRelayHttpServer } from "../server.js";
import { loadDingTalkMcpStandaloneConfig } from "./config.js";
import { createDingTalkMcpSessionModule } from "./module.js";

const config = loadDingTalkMcpStandaloneConfig();
const application = new RelayRuntime();
application.register(createDingTalkMcpSessionModule(config.session));
await application.initialize();
const server = createRelayHttpServer({ access: { adminToken: config.adminToken, trustedWebhookIps: [] },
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
