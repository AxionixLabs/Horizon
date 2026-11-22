import { randomInt } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

/** Some Windows ephemeral ranges include browser-blocked service ports (2049,
 * for example). Bind a free dynamic/private port without disabling browser safety. */
export async function listenForBrowser(server: Server): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const error = (cause: Error) => { server.off("listening", ready); reject(cause); };
        const ready = () => { server.off("error", error); resolve(); };
        server.once("error", error).once("listening", ready).listen(randomInt(49152, 65536), "127.0.0.1");
      });
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    } catch (error) {
      // Windows can reserve private port blocks for Hyper-V/WSL; those report
      // EACCES rather than EADDRINUSE, so try another port in the same safe range.
      if (!(error instanceof Error) || !("code" in error) || (error.code !== "EADDRINUSE" && error.code !== "EACCES")) throw error;
    }
  }
  throw new Error("No free browser test port in the dynamic/private range");
}
