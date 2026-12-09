import { useEffect, useRef, useState, type RefObject } from "react";
import "./horizon-backdrop.css";

export type HorizonBackdropVariant = "galaxy" | "auth";

interface HorizonBackdropProps {
  readonly variant?: HorizonBackdropVariant;
  readonly reducedMotion?: boolean;
  readonly interactiveTargetRef?: RefObject<HTMLElement | null>;
}

export function usePrefersReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reducedMotion;
}

export function HorizonBackdrop({ variant = "galaxy", reducedMotion, interactiveTargetRef }: HorizonBackdropProps) {
  const arc = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLSpanElement>(null);
  const stars = useRef<HTMLCanvasElement>(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const motionReduced = reducedMotion ?? prefersReducedMotion;
  useEffect(() => {
    const target = interactiveTargetRef?.current;
    const arcElement = arc.current;
    const glowElement = glow.current;
    const canvas = stars.current;
    const context = canvas?.getContext("2d");
    if (!target || !arcElement || !glowElement || !canvas || !context) return;
    const particles: Array<{ x: number; y: number; size: number; alpha: number; life: number; maxLife: number; vx: number; vy: number; phase: number }> = [];
    let width = 0, height = 0, lastX = -1, lastY = -1, starsFrame = 0, glowFrame = 0;
    const resize = () => {
      const rect = canvas.getBoundingClientRect(), ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width; height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * ratio)); canvas.height = Math.max(1, Math.floor(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    const paint = () => {
      starsFrame = 0;
      context.clearRect(0, 0, width, height);
      for (let index = particles.length - 1; index >= 0; index--) {
        const particle = particles[index]!;
        particle.life -= 1; particle.x += particle.vx; particle.y += particle.vy;
        if (particle.life <= 0) { particles.splice(index, 1); continue; }
        const progress = particle.life / particle.maxLife;
        const alpha = particle.alpha * progress * (.58 + Math.sin(particle.phase + particle.life * .18) * .42);
        const length = particle.size * (1 + (1 - progress) * 1.8);
        context.save(); context.globalAlpha = Math.max(0, alpha); context.shadowBlur = particle.size * 5; context.shadowColor = "#ffd9a0";
        context.fillStyle = "#fff1cf"; context.beginPath(); context.arc(particle.x, particle.y, particle.size * .7, 0, Math.PI * 2); context.fill();
        context.strokeStyle = "#ffe4b4"; context.lineWidth = .7; context.beginPath(); context.moveTo(particle.x - length, particle.y); context.lineTo(particle.x + length, particle.y); context.moveTo(particle.x, particle.y - length); context.lineTo(particle.x, particle.y + length); context.stroke(); context.restore();
      }
      if (particles.length) starsFrame = requestAnimationFrame(paint);
    };
    const schedule = () => { if (!starsFrame) starsFrame = requestAnimationFrame(paint); };
    const createStars = (x: number, y: number, distance: number) => {
      const horizonY = height * .83 + (y / Math.max(height, 1) - .5) * Math.min(34, height * .08);
      const count = Math.max(1, Math.min(5, Math.floor(distance / 18)));
      for (let index = 0; index < count; index++) {
        const maxLife = 24 + Math.random() * 26;
        particles.push({ x: x + (Math.random() - .5) * 18, y: horizonY + (Math.random() - .5) * 16, size: .7 + Math.random() * 1.5, alpha: .48 + Math.random() * .52, life: maxLife, maxLife, vx: (Math.random() - .5) * .24, vy: (Math.random() - .5) * .12, phase: Math.random() * Math.PI * 2 });
      }
      if (particles.length > 72) particles.splice(0, particles.length - 72);
      schedule();
    };
    const observer = new ResizeObserver(resize);
    let targetPosition = 50, currentPosition = 50;
    let targetOffsetX = 0, currentOffsetX = 0;
    let targetOffsetY = 0, currentOffsetY = 0;
    let targetTilt = 0, currentTilt = 0;
    let targetScaleY = 1, currentScaleY = 1;
    const write = () => {
      glowFrame = 0;
      const delta = targetPosition - currentPosition;
      currentPosition += delta * .14;
      currentOffsetX += (targetOffsetX - currentOffsetX) * .12;
      currentOffsetY += (targetOffsetY - currentOffsetY) * .12;
      currentTilt += (targetTilt - currentTilt) * .12;
      currentScaleY += (targetScaleY - currentScaleY) * .12;
      glowElement.style.setProperty("--horizon-glow-left", `${currentPosition}%`);
      arcElement.style.setProperty("--horizon-offset-x", `${currentOffsetX}px`);
      arcElement.style.setProperty("--horizon-offset-y", `${currentOffsetY}px`);
      arcElement.style.setProperty("--horizon-tilt", `${currentTilt}deg`);
      arcElement.style.setProperty("--horizon-scale-y", `${currentScaleY}`);
      if (Math.abs(delta) > .08 || Math.abs(targetOffsetX - currentOffsetX) > .05 || Math.abs(targetOffsetY - currentOffsetY) > .05 || Math.abs(targetTilt - currentTilt) > .01 || Math.abs(targetScaleY - currentScaleY) > .001) {
        glowFrame = requestAnimationFrame(write);
      }
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = target.getBoundingClientRect();
      if (!rect.width) return;
      const horizontal = Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1));
      const vertical = Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1));
      targetPosition = Math.max(22, Math.min(78, (horizontal + 1) * 28 + 22));
      targetOffsetX = horizontal * 14;
      targetOffsetY = vertical * 10;
      targetTilt = horizontal * -1.6;
      targetScaleY = 1 - vertical * .045;
      const canvasRect = canvas.getBoundingClientRect(), x = event.clientX - canvasRect.left, y = event.clientY - canvasRect.top;
      if (!motionReduced && lastX >= 0) createStars(x, y, Math.hypot(x - lastX, y - lastY));
      lastX = x; lastY = y;
      if (motionReduced) {
        currentPosition = targetPosition;
        glowElement.style.setProperty("--horizon-glow-left", `${currentPosition}%`);
        return;
      }
      if (!glowFrame) glowFrame = requestAnimationFrame(write);
    };
    const leave = () => {
      targetPosition = 50;
      targetOffsetX = 0;
      targetOffsetY = 0;
      targetTilt = 0;
      targetScaleY = 1;
      lastX = -1;
      lastY = -1;
      if (motionReduced) {
        currentPosition = targetPosition;
        glowElement.style.setProperty("--horizon-glow-left", `${currentPosition}%`);
        return;
      }
      if (!glowFrame) glowFrame = requestAnimationFrame(write);
    };
    glowElement.style.setProperty("--horizon-glow-left", "50%");
    arcElement.style.setProperty("--horizon-offset-x", "0px");
    arcElement.style.setProperty("--horizon-offset-y", "0px");
    arcElement.style.setProperty("--horizon-tilt", "0deg");
    arcElement.style.setProperty("--horizon-scale-y", "1");
    observer.observe(canvas);
    resize();
    target.addEventListener("pointermove", move, { passive: true });
    target.addEventListener("pointerleave", leave, { passive: true });
    return () => {
      observer.disconnect();
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerleave", leave);
      if (starsFrame) cancelAnimationFrame(starsFrame);
      if (glowFrame) cancelAnimationFrame(glowFrame);
    };
  }, [interactiveTargetRef, motionReduced]);
  return <div className="horizon-backdrop" data-variant={variant} aria-hidden="true">
    <canvas ref={stars} className="horizon-stars" />
    <div ref={arc} className="horizon-arc">
      <span className="horizon-rays" />
      <span className="horizon-body" />
      <span ref={glow} className="horizon-glow" />
    </div>
  </div>;
}
