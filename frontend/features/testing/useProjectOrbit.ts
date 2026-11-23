import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";

export interface OrbitAngle { yaw: number; pitch: number }
const INITIAL: OrbitAngle = { yaw: -.35, pitch: .18 };
const clampPitch = (value: number) => Math.max(-.65, Math.min(.65, value));

/** Animation only runs while the chart is visible and nobody is inspecting it. */
export function useProjectOrbit(root: RefObject<HTMLElement | null>, enabled: boolean, draw: (angle: OrbitAngle) => void) {
  const angle = useRef(INITIAL);
  const drawFrame = useRef(draw);
  useLayoutEffect(() => { drawFrame.current = draw; }, [draw]);
  const setAngle = (value: OrbitAngle) => { angle.current = value; drawFrame.current(value); };
  // Each page load starts playing; the pause button controls this mounted session.
  const [playback, setPlayback] = useState(true);
  const playing = enabled && playback;
  const [visible, setVisible] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; angle: OrbitAngle; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!enabled || !playing || !visible || hovering || focused || dragging) return;
    let frame = 0;
    let previous: number | undefined;
    const tick = (time: number) => {
      const elapsed = previous === undefined ? 0 : Math.min(time - previous, 50);
      previous = time;
      // Time-based motion at the display refresh rate, without a React render per frame.
      if (elapsed) setAngle({ ...angle.current, yaw: (angle.current.yaw + elapsed * .0002) % (Math.PI * 2) });
      frame = requestAnimationFrame(tick);
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      previous = undefined;
      if (!document.hidden) frame = requestAnimationFrame(tick);
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("visibilitychange", visibility); };
  }, [enabled, playing, visible, hovering, focused, dragging]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    setFocused(false);
    suppressClick.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, angle: angle.current, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    if (!start.moved) {
      start.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    suppressClick.current = true;
    setAngle({ yaw: start.angle.yaw + dx * .008, pitch: clampPitch(start.angle.pitch - (event.pointerType === "touch" ? 0 : dy * .006)) });
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const moved = drag.current.moved;
    drag.current = null;
    setDragging(false);
    if (moved) setHovering(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(event.key)) return;
    event.preventDefault();
    setAngle(event.key === "Home" ? INITIAL : {
      yaw: angle.current.yaw + (event.key === "ArrowLeft" ? -.15 : event.key === "ArrowRight" ? .15 : 0),
      pitch: clampPitch(angle.current.pitch + (event.key === "ArrowUp" ? .1 : event.key === "ArrowDown" ? -.1 : 0)),
    });
  };
  return {
    angle: angle.current, getAngle: () => angle.current, playing, dragging, setHovering, setFocused,
    toggle: () => setPlayback(!playing),
    reset: () => setAngle(INITIAL),
    events: {
      onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onLostPointerCapture: endDrag, onKeyDown,
      onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
        if (suppressClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
      },
    },
  };
}
