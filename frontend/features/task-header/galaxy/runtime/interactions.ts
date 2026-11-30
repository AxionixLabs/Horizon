import { axisAngle, dragOrientation, relativeRotation, trackballRotation, turn, type Trackball } from "../math/quaternion.js";
import type { Orientation, Quaternion } from "../model/types.js";

interface InteractionActions {
  inspect(systemId: string, keyboard: boolean, nodeId?: string): void;
  aim(x: number, y: number): void;
  pick(x: number, y: number): string;
  current(preferred: string): string;
  orientation(id: string): Orientation;
  rotate(id: string, value: Orientation): void;
  trackball(id: string): Trackball;
  coast(id: string, delta: Quaternion, milliseconds: number): void;
  drag(id: string): void;
  reset(id?: string): void;
  activate(button: HTMLButtonElement): void;
  canMove(): boolean;
  canAim(): boolean;
  requestFrame(): void;
}
export function bindInteractions(root: HTMLElement, actions: InteractionActions) {
  const subscriptions: (() => void)[] = [];
  const listen = <K extends keyof HTMLElementEventMap>(type: K, callback: (event: HTMLElementEventMap[K]) => void, capture = false) => {
    root.addEventListener(type, callback, capture); subscriptions.push(() => root.removeEventListener(type, callback, capture));
  };
  let dragging: { pointer: number; system: string; x: number; y: number; pose: Orientation; ball: Trackball; moved: boolean; stamp: number; delta: Quaternion | null; interval: number } | null = null;
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; angle: number; pose: Orientation } | null = null;
  let suppressClick = false;
  let pendingMove: { clientX: number; clientY: number; shiftKey: boolean; timeStamp: number } | null = null;
  let pendingHover: Pick<PointerEvent, "clientX" | "clientY" | "target"> | null = null;
  const systemFor = (target: EventTarget | null) => target instanceof Element && root.contains(target) && target.closest("button") ? target.closest<HTMLElement>("[data-scene]")?.dataset.scene ?? "" : "";
  const nodeFor = (target: EventTarget | null) => {
    const button = target instanceof Element && root.contains(target) ? target.closest<HTMLButtonElement>("button") : null;
    return button?.dataset.attentionNode ?? button?.dataset.node ?? "";
  };
  const pick = (event: Pick<PointerEvent, "clientX" | "clientY" | "target">, box?: DOMRect) => {
    if (event.target instanceof Element && event.target.closest("[data-galaxy-control]")) return "";
    const direct = systemFor(event.target); if (direct) return direct;
    box ??= root.getBoundingClientRect(); return actions.pick(event.clientX - box.left, event.clientY - box.top);
  };
  const cancel = () => {
    const previous = dragging; dragging = null; pendingHover = null; pendingMove = null;
    for (const id of touches.keys()) if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
    touches.clear(); pinch = null;
    root.classList.remove("is-dragging"); actions.drag("");
    if (previous && root.hasPointerCapture(previous.pointer)) root.releasePointerCapture(previous.pointer);
  };
  const flushGesture = () => {
    const event = pendingMove; pendingMove = null;
    if (!event || !dragging || !actions.canMove()) return;
    if (pinch) {
      const [a, b] = touches.values();
      if (!a || !b) return;
      const distance = Math.hypot(b.x-a.x, b.y-a.y), angle = Math.atan2(b.y-a.y, b.x-a.x);
      actions.rotate(dragging.system, { ...turn(pinch.pose, axisAngle(0, 0, 1, angle-pinch.angle)), zoom: pinch.pose.zoom*distance/pinch.distance });
      return;
    }
    const dx = event.clientX - dragging.x, dy = event.clientY - dragging.y;
    const next = event.shiftKey ? dragOrientation(dragging.pose, dx, 0, true)
      : trackballRotation(dragging.pose, dragging.x, dragging.y, event.clientX, event.clientY, dragging.ball);
    dragging.delta = relativeRotation(dragging.pose, next); dragging.interval = event.timeStamp - dragging.stamp;
    actions.rotate(dragging.system, next);
    dragging.pose = actions.orientation(dragging.system); dragging.x = event.clientX; dragging.y = event.clientY; dragging.stamp = event.timeStamp;
  };
  const queueGesture = (event: PointerEvent) => {
    // A modifier change is a gesture boundary; do not reinterpret earlier movement as roll.
    if (!pinch && pendingMove && pendingMove.shiftKey !== event.shiftKey) flushGesture();
    pendingMove ??= { clientX: 0, clientY: 0, shiftKey: false, timeStamp: 0 };
    pendingMove.clientX = event.clientX; pendingMove.clientY = event.clientY;
    pendingMove.shiftKey = event.shiftKey; pendingMove.timeStamp = event.timeStamp;
    actions.requestFrame();
  };
  listen("pointerdown", event => {
    pendingHover = null;
    if (event.target instanceof Element && event.target.closest("[data-attention-node], [data-galaxy-control]")) { suppressClick = false; return; }
    if (event.pointerType === "touch" && dragging && touches.size === 1 && actions.canMove()) {
      // Commit the last one-finger pose before taking the two-finger baseline.
      flushGesture();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [a, b] = [...touches.values()];
      pinch = { distance: Math.max(1, Math.hypot(b!.x-a!.x, b!.y-a!.y)), angle: Math.atan2(b!.y-a!.y, b!.x-a!.x), pose: actions.orientation(dragging.system) };
      dragging.moved = true; dragging.delta = null; suppressClick = true;
      root.setPointerCapture(event.pointerId); root.setPointerCapture(dragging.pointer); root.classList.add("is-dragging"); actions.drag(dragging.system);
      return;
    }
    if (dragging || event.button !== 0 || !event.isPrimary || !actions.canMove()) return;
    // Touch drags start on a body; empty space retains native vertical page scrolling.
    if (event.pointerType === "touch" && !systemFor(event.target)) return;
    const system = pick(event); suppressClick = false;
    if (!system) return;
    actions.inspect("", true);
    const box = root.getBoundingClientRect(), ball = actions.trackball(system);
    ball.x += box.left; ball.y += box.top;
    dragging = { pointer: event.pointerId, system, x: event.clientX, y: event.clientY, pose: actions.orientation(system), ball, moved: false, stamp: event.timeStamp, delta: null, interval: 0 };
    if (event.pointerType === "touch") touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  listen("pointermove", event => {
    if (dragging?.pointer === event.pointerId && !(event.buttons & 1)) cancel();
    if (!actions.canMove()) { if (dragging) cancel(); return; }
    if (dragging && pinch && touches.has(event.pointerId)) {
      const touch = touches.get(event.pointerId)!; touch.x = event.clientX; touch.y = event.clientY;
      queueGesture(event);
      return;
    }
    if (dragging) {
      if (dragging.pointer !== event.pointerId) return;
      const touch = touches.get(event.pointerId);
      if (touch) { touch.x = event.clientX; touch.y = event.clientY; }
      const dx = event.clientX - dragging.x, dy = event.clientY - dragging.y;
      if (!dragging.moved && Math.hypot(dx, dy) > 6) {
        dragging.moved = true; root.setPointerCapture(event.pointerId); root.classList.add("is-dragging");
        actions.inspect("", false); actions.drag(dragging.system);
      }
      if (dragging.moved) {
        suppressClick = true;
        queueGesture(event);
      }
    } else if (event.pointerType !== "touch" && !event.buttons) {
      // A fast pointer can deliver several events per display frame. Keep only its latest position.
      pendingHover = { clientX: event.clientX, clientY: event.clientY, target: event.target };
      actions.requestFrame();
    }
  });
  const end = (event: PointerEvent) => {
    if (!dragging || dragging.pointer !== event.pointerId && !touches.has(event.pointerId)) return;
    // Release may arrive before the next frame; cancellation must instead discard it.
    if (event.type === "pointerup") flushGesture();
    const previous = dragging;
    const coast = event.type === "pointerup" && !pinch && previous.moved && previous.delta && event.timeStamp - previous.stamp < 70;
    cancel();
    if (coast) actions.coast(previous.system, previous.delta!, previous.interval);
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (event.pointerType !== "touch") actions.inspect(systemFor(target), false, nodeFor(target));
  };
  listen("pointerup", end); listen("pointercancel", end); listen("lostpointercapture", end);
  listen("click", event => {
    if (suppressClick && event.detail > 0) { suppressClick = false; event.preventDefault(); event.stopPropagation(); return; }
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (button && root.contains(button) && !button.disabled) actions.activate(button);
  }, true);
  listen("pointerover", event => { if (!dragging?.moved && event.pointerType !== "touch") actions.inspect(systemFor(event.target), false, nodeFor(event.target)); });
  listen("pointerout", event => { if (!dragging?.moved && event.pointerType !== "touch") actions.inspect(systemFor(event.relatedTarget), false, nodeFor(event.relatedTarget)); });
  listen("pointerleave", () => {
    pendingHover = null;
    if (dragging?.moved) return;
    if (dragging) cancel();
    root.classList.remove("has-drag-target"); actions.inspect("", false); actions.aim(0, 0);
  });
  listen("focusin", event => { const visible = event.target instanceof Element && event.target.matches(":focus-visible"); actions.inspect(visible ? systemFor(event.target) : "", true, visible ? nodeFor(event.target) : ""); });
  listen("focusout", () => actions.inspect("", true));
  listen("keydown", event => {
    if (event.target instanceof Element && event.target.closest("[data-galaxy-control]")) return;
    if (event.key === "Escape" && dragging) { event.preventDefault(); cancel(); return; }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "+", "=", "-"].includes(event.key)) return;
    const id = actions.current(systemFor(event.target)); if (!id || !actions.canMove()) return;
    event.preventDefault();
    if (event.key === "Home") actions.reset(id);
    else if (["+", "=", "-"].includes(event.key)) { const pose = actions.orientation(id); actions.rotate(id, { ...pose, zoom: pose.zoom * (event.key === "-" ? .92 : 1.08) }); }
    else actions.rotate(id, dragOrientation(actions.orientation(id), event.key === "ArrowLeft" ? -12 : event.key === "ArrowRight" ? 12 : 0, event.key === "ArrowUp" ? -12 : event.key === "ArrowDown" ? 12 : 0, event.shiftKey));
  });
  const wheel = (event: WheelEvent) => {
    if (event.target instanceof Element && event.target.closest("[data-galaxy-control]")) return;
    if (!actions.canMove() || dragging || event.ctrlKey) return;
    const box = root.getBoundingClientRect(), id = systemFor(event.target) || actions.pick(event.clientX-box.left, event.clientY-box.top);
    if (!id) return;
    event.preventDefault();
    const pose = actions.orientation(id), delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height : 1);
    actions.rotate(id, { ...pose, zoom: pose.zoom * Math.exp(-Math.max(-160, Math.min(160, delta))*.0018) });
  };
  root.addEventListener("wheel", wheel, { passive: false }); subscriptions.push(() => root.removeEventListener("wheel", wheel));
  const blur = () => { cancel(); actions.inspect("", false); actions.inspect("", true); };
  window.addEventListener("blur", blur);
  return {
    cancel,
    /** Called at the beginning of the shared render frame, before style writes. */
    flush() {
      flushGesture();
      const event = pendingHover; pendingHover = null;
      if (!event || dragging || !actions.canMove()) return;
      const box = root.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const target = pick(event, box);
      if (actions.canAim()) actions.aim((event.clientX - box.left - box.width / 2) / box.width * 24, (event.clientY - box.top - box.height / 2) / box.height * 16);
      root.classList.toggle("has-drag-target", Boolean(target));
    },
    dispose() { for (const remove of subscriptions) remove(); window.removeEventListener("blur", blur); cancel(); root.classList.remove("has-drag-target"); },
  };
}
