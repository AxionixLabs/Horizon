export const AUTH_CHANGED_EVENT = "relayhub:permissions-changed";
export const AUTH_CHANNEL = "relayhub:auth";

/** A hint only: every recipient obtains its own permissions from the server. */
export function notifyAuthChanged() {
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
  try {
    const channel = new BroadcastChannel(AUTH_CHANNEL);
    channel.postMessage("changed");
    channel.close();
  } catch { /* Focus and visible-page polling also work when channels are unavailable. */ }
}
