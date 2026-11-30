import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../shared/Icon.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import "./header-access-notice.css";

/** One access response, with preloading and motion completing before the host navigates. */
export function HeaderAccessNotice({ title, anchor, authorized, reducedMotion, prepare, onContinue, onClose }: {
  title: string; anchor: HTMLElement; authorized: boolean; reducedMotion: boolean;
  prepare: () => Promise<void>; onContinue: () => void; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null), trigger = useRef(anchor), dismiss = useRef<HTMLButtonElement>(null);
  const latest = useRef({ prepare, onContinue, authorized }), entered = useRef(false);
  latest.current = { prepare, onContinue, authorized };
  const [ready, setReady] = useState(false), [motionDone, setMotionDone] = useState(reducedMotion);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const id = useId();
  useEffect(() => {
    if (!authorized) return;
    let current = true;
    setReady(false); setFailed(false);
    void Promise.resolve().then(() => latest.current.prepare()).then(() => { if (current) setReady(true); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [authorized, attempt]);
  useEffect(() => { if (reducedMotion) setMotionDone(true); }, [reducedMotion]);
  const departing = authorized && ready && motionDone && !failed;
  const finish = () => {
    if (entered.current || !latest.current.authorized) return;
    entered.current = true; latest.current.onContinue();
  };
  useEffect(() => { if (departing && reducedMotion) finish(); }, [departing, reducedMotion]);
  const close = (restoreFocus = false) => {
    onClose();
    if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
  };
  useAnchoredPopover(true, panel, trigger, panel, close, { minWidth: 312, maxHeight: 360, align: "end" });
  useLayoutEffect(() => { dismiss.current?.focus({ preventScroll: true }); }, []);
  return <div ref={panel} popover="manual" className="header-access-notice" role="dialog" aria-modal="false"
    aria-labelledby={`${id}-title ${id}-status`} aria-describedby={`${id}-description`} data-reduced-motion={reducedMotion}
    data-authorized={authorized && !failed} data-leaving={departing}
    onAnimationEnd={event => {
      if (event.animationName === "header-access-scan") setMotionDone(true);
      if (event.animationName === "header-access-depart" && departing) finish();
    }}>
    <div className="header-access-heading"><span id={`${id}-title`}>{title}</span><span>{authorized ? "星际通行" : "访问控制"}</span></div>
    <div className="header-access-state">
      <div key={attempt} className="header-access-seal" aria-hidden="true"><Icon name={authorized && !failed ? "shield" : "lock"} /></div>
      <div><h2 id={`${id}-status`}>{failed ? "暂时无法进入" : authorized ? "已授权" : "未授权"}</h2><span>{failed ? "页面资源未能载入" : authorized ? "通行权限已确认" : "此空间尚未向你开放"}</span></div>
    </div>
    <p id={`${id}-description`}>{failed ? "请检查网络后重试，也可以返回星图。" : authorized ? `即将进入${title}，你的星图位置会保留。` : "请联系超级管理员，将你加入已授权的分组。"}</p>
    <div className="header-access-footer"><span aria-hidden="true">{failed ? "连接未完成" : authorized ? "准备进入" : "访问受限"}</span>
      {failed && <button type="button" onClick={() => { setReady(false); setFailed(false); setMotionDone(reducedMotion); setAttempt(value => value + 1); }}>重试</button>}
      <button ref={dismiss} type="button" onClick={() => close(true)}>{authorized && !failed ? "取消" : "返回星图"}<Icon name="arrow" /></button>
    </div>
  </div>;
}
