import type { Server, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Streaming lifecycle belongs to HTTP, independent of the business resource. */
export function eventStreamResponder(server: Server) {
  const active = new Set<ServerResponse>();
  let closing = false;
  const closeServer = server.close.bind(server);
  server.close = callback => {
    closing = true;
    for (const response of active) response.destroy();
    return closeServer(callback);
  };
  return async (response: ServerResponse, body: AsyncIterable<string>, authorized: () => Promise<boolean>, signal: AbortSignal) => {
    if (closing || active.size >= 1000) { response.writeHead(503, { "retry-after": "15" }); response.end(); return; }
    active.add(response);
    const lifetime = new AbortController();
    const abort = () => lifetime.abort();
    response.once("close", abort);
    // Renew the connection periodically; EventSource reconnect always rechecks current permissions.
    const lease = setTimeout(abort, 5 * 60 * 1000); lease.unref();
    const combined = AbortSignal.any([signal, lifetime.signal]);
    response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-store, no-transform",
      "x-accel-buffering": "no", "x-content-type-options": "nosniff" });
    response.flushHeaders();
    async function* checked() {
      for await (const chunk of body) {
        if (combined.aborted || !await authorized()) return;
        yield chunk;
      }
    }
    try { await pipeline(Readable.from(checked()), response, { signal: combined }); }
    catch { response.destroy(); }
    finally { clearTimeout(lease); response.off("close", abort); active.delete(response); }
  };
}
