import { loadConfig } from "./config.js";
import { createDefaultRelayApplication } from "./application.js";
import { createRelayServer } from "./server.js";
import { PLATFORM_BRAND } from "./branding.js";

const config = loadConfig();
const application = createDefaultRelayApplication(config);
await application.initialize();
const server = createRelayServer(config, application);
server.listen(config.port, config.host, () => {
  console.log(`${PLATFORM_BRAND.name} listening on http://${config.host}:${config.port}/webhook`);
});

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  server.close(() => application.dispose()
    .catch((error: unknown) => console.error(error))
    .finally(() => process.exit(0)));
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
