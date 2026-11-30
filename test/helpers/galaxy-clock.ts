import type { Page } from "playwright-core";

/** Test-only control of the production RAF; never adds a clock or a debug hook to the scene. */
export async function installGalaxyClock(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem("galaxy:event-seed", "713");
    const nativeFrame = window.requestAnimationFrame.bind(window), nativeCancel = window.cancelAnimationFrame.bind(window);
    const pending = new Map<number, { callback: FrameRequestCallback; native: number }>();
    let serial = 0, manual = false, time = 0;
    window.requestAnimationFrame = callback => {
      const id = ++serial;
      const native = nativeFrame(stamp => { if (manual || !pending.has(id)) return; pending.delete(id); time = stamp; callback(stamp); });
      pending.set(id, { callback, native }); return id;
    };
    window.cancelAnimationFrame = id => { const item = pending.get(id); if (item) nativeCancel(item.native); pending.delete(id); };
    window.galaxyAdvance = frames => {
      manual = true;
      for (let i = 0; i < frames; i++) {
        time += 100;
        for (const [id, item] of [...pending]) { nativeCancel(item.native); pending.delete(id); item.callback(time); }
      }
      return pending.size;
    };
  });
}
