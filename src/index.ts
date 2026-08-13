import { loadConfig } from "./config.js";
import { createRelayServer } from "./server.js";

const config = loadConfig();
const server = createRelayServer(config);
server.listen(config.port, config.host, () => {
  console.log(`RelayHub listening on http://${config.host}:${config.port}/webhook`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
