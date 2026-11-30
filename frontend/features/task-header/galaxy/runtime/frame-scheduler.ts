export interface FrameDriver {
  frame(callback: FrameRequestCallback): number;
  cancelFrame(id: number): void;
}
const browserDriver: FrameDriver = {
  frame: callback => requestAnimationFrame(callback), cancelFrame: id => cancelAnimationFrame(id),
};

/** One coalesced callback per presentation frame; idle scenes request no callbacks. */
export function createFrameScheduler(callback: FrameRequestCallback, driver = browserDriver) {
  let frame = 0, disposed = false;
  const cancel = () => {
    if (frame) driver.cancelFrame(frame);
    frame = 0;
  };
  return {
    request() {
      if (disposed || frame) return;
      frame = driver.frame(time => { frame = 0; callback(time); });
    },
    cancel,
    dispose() { if (disposed) return; disposed = true; cancel(); },
  };
}
