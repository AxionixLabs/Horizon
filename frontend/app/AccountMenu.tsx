import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../shared/Icon.js";
import { useFeedback } from "../shared/FeedbackProvider.js";
import { useAnchoredPopover } from "../shared/useAnchoredPopover.js";
import { accountRoleOptions } from "./account-types.js";
import { useAuth } from "./auth.js";
import "./account-menu.css";

export function AccountMenu({ onChangePassword }: { onChangePassword: () => void }) {
  const { user, logout } = useAuth();
  const { notify } = useFeedback();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const locked = useRef(false), initialFocus = useRef("first");
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  };
  useAnchoredPopover(open, root, trigger, menu, close, { minWidth: 240, align: "end" });
  useLayoutEffect(() => {
    if (!open) return;
    const items = menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    (initialFocus.current === "last" ? items?.[items.length - 1] : items?.[0])?.focus({ preventScroll: true });
  }, [open]);
  if (!user) return null;
  const name = user.displayName || user.username;
  const role = [...accountRoleOptions].reverse().find(option => user.roles.includes(option.value)) ?? accountRoleOptions[0];
  const keyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  const signOut = async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    try { await logout(); }
    catch { notify("退出失败，请重试。", true); }
    finally { locked.current = false; setBusy(false); }
  };
  return <div className="platform-account" ref={root}>
    <button className="platform-account-trigger" ref={trigger} type="button" aria-label={`账号菜单：${name}，${role.label}`} title={`${name} · ${role.label}`} aria-haspopup="menu" aria-expanded={open} aria-controls="platform-account-menu" onClick={() => { initialFocus.current = "first"; setOpen(current => !current); }} onKeyDown={event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault(); initialFocus.current = event.key === "ArrowUp" ? "last" : "first"; setOpen(true);
    }}>
      <span className="platform-account-avatar" data-role={role.value} aria-hidden="true"><Icon name={role.iconName} /></span>
      <span className="platform-account-copy"><strong>{name}</strong><small>{role.label}</small></span>
      <Icon name="chevron" />
    </button>
    <div className="platform-account-menu" id="platform-account-menu" ref={menu} popover="manual" role="menu" aria-label="账号操作" aria-hidden={!open} inert={!open} onKeyDown={keyDown}>
      {!user.roles.includes("guest") && <div className="platform-account-summary" role="presentation"><span>登录账号</span><strong>{user.username}</strong></div>}
      <div className="platform-account-options" role="presentation">
        {!user.roles.includes("guest") && <><button type="button" role="menuitem" tabIndex={-1} disabled={busy} onClick={() => { close(true); onChangePassword(); }}><Icon name="lock" /><span>修改密码</span></button>
        <div className="platform-account-divider" role="separator" /></>}
        <button type="button" role="menuitem" tabIndex={-1} disabled={busy} onClick={() => void signOut()}><Icon name="logout" /><span>{busy ? "正在退出…" : "退出登录"}</span></button>
      </div>
    </div>
  </div>;
}
