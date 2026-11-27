import type { TestReportSignature } from "../../../src/test-reports/types.js";
import { platformIconUrl } from "../../shared/platform-assets.js";

const HOLD_MS = 3000;
type SigningState = "idle" | "holding" | "pending" | "done";

/** A deliberate gesture only; authorization and revision checks remain on the server. */
export function mountReportSigning(dialog: HTMLDialogElement, signal: AbortSignal, confirm: () => Promise<{ signature?: TestReportSignature; error?: string }>) {
  const button = dialog.querySelector<HTMLButtonElement>("[data-sign-hold]")!;
  const label = dialog.querySelector<HTMLElement>("[data-sign-button-label]")!;
  const counter = dialog.querySelector<HTMLElement>("[data-sign-counter]")!;
  const ringLabel = dialog.querySelector<HTMLElement>("[data-sign-state-label]")!;
  const error = dialog.querySelector<HTMLElement>("[data-sign-error]")!;
  const live = dialog.querySelector<HTMLElement>("[data-sign-live]")!;
  const receipt = dialog.querySelector<HTMLElement>("[data-sign-receipt]")!;
  const personNote = dialog.querySelector<HTMLElement>(".rd-sign-person-note")!;
  let state: SigningState = "idle", blocked = "", frame = 0, startedAt = 0;
  let gesture: number | string | undefined, closeOnClick = false;

  dialog.querySelectorAll<HTMLImageElement>("[data-sign-platform]").forEach(img => {
    img.src = platformIconUrl(img.dataset.signPlatform!);
  });
  const message = (value: string) => {
    error.textContent = value;
    dialog.classList.toggle("has-sign-error", Boolean(value));
  };
  const progress = (value: number) => {
    dialog.style.setProperty("--sign-progress", String(value));
    counter.textContent = `${Math.max(0, 3 * (1 - value)).toFixed(1)} s`;
  };
  const setState = (value: SigningState) => {
    state = value; dialog.dataset.signState = value;
    button.disabled = value === "pending" || (value !== "done" && Boolean(blocked));
    button.setAttribute("aria-busy", String(value === "pending"));
    label.textContent = { idle: "长按 3 秒，确认签发", holding: "继续按住，松开取消", pending: "正在确认签发", done: "完成" }[value];
    ringLabel.textContent = { idle: "等待签发", holding: "确认意愿", pending: "正在签发", done: "签发完成" }[value];
    personNote.textContent = value === "done" ? "已进入待发布" : "签发后进入待发布";
    button.setAttribute("aria-label", value === "done" ? "完成签发，关闭确认" : "按住三秒签发报告，提前松开取消");
    if (value === "pending" || value === "done") counter.textContent = value === "pending" ? "确认中" : "已签发";
  };
  const cancel = () => {
    if (state !== "holding") return;
    cancelAnimationFrame(frame); gesture = undefined;
    progress(0); setState("idle"); live.textContent = "已取消本次长按，尚未提交签发";
  };
  const commit = async () => {
    gesture = undefined; setState("pending"); live.textContent = "正在提交签发，请稍候";
    try {
      const result = await confirm();
      if (signal.aborted) return;
      if (result.signature) {
        receipt.textContent = `${result.signature.displayName} · 已签发`;
        setState("done"); live.textContent = "签发成功，本报告覆盖的平台已进入待发布";
      } else {
        progress(0); setState("idle"); message(result.error || blocked || "签发未完成，请重新确认后长按重试");
      }
    } catch {
      if (signal.aborted) return;
      progress(0); setState("idle"); message("签发结果暂时无法确认，请重新读取报告后确认");
    }
  };
  const tick = (now: number) => {
    if (state !== "holding") return;
    if (!dialog.open || document.hidden || blocked) { cancel(); return; }
    const value = Math.min(1, (now - startedAt) / HOLD_MS);
    progress(value);
    if (value < 1) frame = requestAnimationFrame(tick);
    else void commit();
  };
  const begin = (input: number | string) => {
    if (state !== "idle" || blocked || !dialog.open || button.disabled) return;
    gesture = input; closeOnClick = false; message(""); startedAt = performance.now();
    setState("holding"); live.textContent = "继续按住，提前松开即可取消";
    frame = requestAnimationFrame(tick);
  };
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault(); button.focus({ preventScroll: true }); closeOnClick = state === "done";
    begin(event.pointerId);
  }, { signal });
  button.addEventListener("pointerleave", event => { if (gesture === event.pointerId) cancel(); }, { signal });
  button.addEventListener("pointermove", event => {
    // Touch pointers are implicitly captured, so leaving the button need not emit pointerleave.
    if (gesture !== event.pointerId) return;
    const rect = button.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) cancel();
  }, { signal });
  button.addEventListener("pointercancel", cancel, { signal });
  button.addEventListener("lostpointercapture", cancel, { signal });
  document.addEventListener("pointerup", event => { if (gesture === event.pointerId) cancel(); }, { signal });
  button.addEventListener("keydown", event => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) { closeOnClick = state === "done"; begin(event.key); }
  }, { signal });
  button.addEventListener("keyup", event => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (closeOnClick && state === "done") dialog.close();
    else if (gesture === event.key) cancel();
  }, { signal });
  button.addEventListener("click", event => {
    // A delayed click from the original hold must not dismiss the success receipt.
    if (state === "done" && (closeOnClick || event.detail === 0)) dialog.close();
  }, { signal });
  button.addEventListener("blur", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); }, { signal });
  dialog.addEventListener("cancel", event => { if (state === "pending") event.preventDefault(); else cancel(); }, { signal });
  dialog.addEventListener("close", () => { cancel(); closeOnClick = false; }, { signal });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog || state === "pending") return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }, { signal });
  dialog.querySelector("form")!.addEventListener("submit", event => event.preventDefault(), { signal });
  signal.addEventListener("abort", () => cancelAnimationFrame(frame), { once: true });
  return {
    reset() {
      cancelAnimationFrame(frame); gesture = undefined; closeOnClick = false; receipt.textContent = "";
      progress(0); setState("idle"); message(""); live.textContent = "";
    },
    update(reason: string) {
      blocked = reason;
      if (state === "pending" || state === "done") return;
      if (reason) cancel();
      button.disabled = Boolean(reason);
      if (dialog.open) message(reason);
    },
  };
}
