import { createHttpServer } from "./http-server.js";
import { createRuntime } from "./runtime.js";

const { config, repository, queue } = await createRuntime();
const server = createHttpServer(repository, queue, config);

server.listen(config.port, config.host, () => {
  console.log(`notification API listening on http://${config.host}:${config.port}`);
});

async function shutdown(): Promise<void> {
  server.close();
  await Promise.all([repository.close(), queue.close()]);
  process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
