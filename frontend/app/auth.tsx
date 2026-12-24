import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { requestJson } from "../shared/api.js";
import { AUTH_CHANGED_EVENT, AUTH_CHANNEL, notifyAuthChanged } from "../shared/auth-events.js";
import { startLiveSync } from "../shared/live-sync.js";
import { createAuthSession, parseAuthSnapshot, type AuthSnapshot } from "./auth-session.js";
import { Icon } from "../shared/Icon.js";
import { HorizonBackdrop, usePrefersReducedMotion } from "../shared/HorizonBackdrop.js";
import { PLATFORM_BRAND, PLATFORM_NAMESPACE } from "../../src/branding.js";
import { ChangePasswordDialog } from "./ChangePasswordDialog.js";

export type { AuthUser } from "./auth-session.js";

interface AuthContextValue extends AuthSnapshot {
  login(username: string, password: string): Promise<void>;
  enterGuest(): Promise<void>;
  logout(): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  refresh(): Promise<void>;
}
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session] = useState(() => createAuthSession(signal => requestJson("/api/v1/auth/me", { signal, cache: "no-store" })));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const refresh = useCallback(() => session.refresh(true).catch(() => {}), [session]);
  useEffect(() => {
    void refresh();
    const expired = () => session.clear();
    let timer: ReturnType<typeof setTimeout> | undefined, channel: BroadcastChannel | undefined;
    const changed = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 50);
    };
    try { channel = new BroadcastChannel(AUTH_CHANNEL); channel.onmessage = event => { if (event.data === "changed") changed(); }; } catch { /* Polling remains available. */ }
    window.addEventListener(`${PLATFORM_NAMESPACE}:session-expired`, expired);
    window.addEventListener(AUTH_CHANGED_EVENT, changed);
    return () => { clearTimeout(timer); channel?.close(); session.cancel(); window.removeEventListener(`${PLATFORM_NAMESPACE}:session-expired`, expired); window.removeEventListener(AUTH_CHANGED_EVENT, changed); };
  }, [refresh, session]);
  useEffect(() => {
    if (!snapshot.user) return;
    return startLiveSync({ refresh: () => session.refresh(), paused: () => false, subscribeReady: () => () => {}, status: () => {} });
  }, [session, snapshot.user?.id]);
  const value = useMemo<AuthContextValue>(() => ({ ...snapshot, refresh,
    async login(username, password) {
      session.cancel();
      const result = await requestJson("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
      const next = parseAuthSnapshot(result);
      if (!next.user) throw new Error("认证服务返回的数据无效");
      const returnTo = new URLSearchParams(location.search).get("returnTo");
      if (!next.user.roles.includes("guest") && !next.user.passwordChangeRequired && returnTo && (returnTo.startsWith("/reports/qa") || /^\/api\/v1\/test-reports\/[A-Za-z0-9_-]{8,128}\/page$/.test(returnTo)) && !returnTo.startsWith("//")) {
        // Navigate before publishing the session so the workspace never flashes
        // between the login form and the report the user originally requested.
        window.location.replace(returnTo);
        return;
      }
      session.accept(result);
      notifyAuthChanged();
    },
    async enterGuest() {
      session.cancel();
      const result = await requestJson("/api/v1/auth/guest", { method: "POST" });
      const next = parseAuthSnapshot(result);
      if (!next.user?.roles.includes("guest") || !next.permissions.includes("assets:read")) throw new Error("访客入口返回的数据无效");
      session.accept(result);
      notifyAuthChanged();
    },
    async logout() {
      await requestJson("/api/v1/auth/logout", { method: "POST" });
      session.clear();
      notifyAuthChanged();
    },
    async changePassword(currentPassword, newPassword) {
      await requestJson("/api/v1/auth/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
      session.clear();
      notifyAuthChanged();
    },
  }), [snapshot, refresh, session]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  if (auth.loading) return <div className="platform-loading" role="status">正在验证登录状态…</div>;
  if (auth.error) return <main className="auth-page"><section className="auth-card" role="alert"><h1>无法验证登录状态</h1><p>{auth.error}</p><button className="btn primary" onClick={() => void auth.refresh()}>重试</button></section></main>;
  if (!auth.user) return <LoginPage />;
  if (auth.user.passwordChangeRequired) return <main className="auth-page"><ChangePasswordDialog required onClose={() => {}} /></main>;
  return <Fragment key={JSON.stringify([auth.user.id, auth.user.roles.includes("guest")])}>{children}</Fragment>;
}
export function LoginPage() {
  const { login, enterGuest } = useAuth();
  const [username, setUsername] = useState(""), [password, setPassword] = useState(""), [showPassword, setShowPassword] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const page = useRef<HTMLElement>(null), locked = useRef(false), usernameInput = useRef<HTMLInputElement>(null), passwordInput = useRef<HTMLInputElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const submit = async () => {
    if (locked.current) return;
    if (!username.trim() || !password) {
      setError(!username.trim() ? "请输入账号" : "请输入密码");
      (!username.trim() ? usernameInput : passwordInput).current?.focus({ preventScroll: true });
      return;
    }
    locked.current = true; setBusy(true); setError("");
    try { await login(username, password); }
    catch (error) {
      setError(error instanceof Error ? error.message : "登录失败，请重试");
      locked.current = false; setBusy(false);
    }
    // Successful login either unmounts this page or navigates to a report.
    // Keep it busy until then rather than briefly reverting to the idle form.
  };
  const guest = async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try { await enterGuest(); }
    catch (error) {
      setError(error instanceof Error ? error.message : "访客入口暂不可用，请重试");
      locked.current = false; setBusy(false);
    }
  };
  return <main ref={page} className="auth-page">
    <div className="auth-background" aria-hidden="true"><HorizonBackdrop variant="auth" reducedMotion={reducedMotion} interactiveTargetRef={page} /></div>
    <div className="auth-layout">
      <section className="auth-story" aria-labelledby="auth-story-title">
        <div className="auth-story-head">
          <div className="auth-brand-lockup"><img src={PLATFORM_BRAND.logoUrl} alt="" /><div><strong id="auth-story-title">{PLATFORM_BRAND.name}</strong><span>{PLATFORM_BRAND.description}</span></div></div>
          <span className="auth-workspace-state"><i />工作空间在线</span>
        </div>
        <div className="auth-story-copy"><p className="auth-kicker">{PLATFORM_BRAND.name} / NEEWER</p></div>
        <div className="auth-route" aria-label="工作路径：任务、验证、发布"><div className="auth-route-line"><span className="is-active" /><span className="is-active" /><span /></div><div className="auth-route-labels"><span><b>01</b>任务</span><span><b>02</b>验证</span><span><b>03</b>发布</span></div></div>
      </section>
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-card-top"><span className="auth-card-kicker">{PLATFORM_BRAND.name} / 访问入口</span><span className="auth-card-index">01</span></div>
        <div className="auth-card-heading"><h2 id="auth-title">登录</h2><p>使用平台账号</p></div>
        <form noValidate aria-busy={busy} onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label className="auth-field"><span className="auth-field-label">账号</span><div className="auth-input-wrap"><span className="auth-input-index" aria-hidden="true"><Icon name="user" /></span><input ref={usernameInput} aria-label="账号" placeholder="账号" required autoComplete="username" readOnly={busy} value={username} onChange={event => setUsername(event.target.value)} /></div></label>
          <label className="auth-field">
            <span className="auth-field-label">密码</span>
            <div className="auth-input-wrap">
              <span className="auth-input-index" aria-hidden="true"><Icon name="lock" /></span>
              <input
                ref={passwordInput}
                aria-label="密码"
                placeholder="密码"
                required
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                readOnly={busy}
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
              <button
                className="auth-password-clear"
                type="button"
                aria-label="清空密码"
                disabled={!password || busy}
                onClick={() => {
                  setPassword("");
                  passwordInput.current?.focus({ preventScroll: true });
                }}
              >
                <Icon name="circle-close" />
              </button>
              <button
                className="auth-password-toggle"
                type="button"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                onClick={() => setShowPassword(current => !current)}
              >
                <Icon name={showPassword ? "eye" : "eye-closed"} />
              </button>
            </div>
          </label>
          <div className="auth-feedback"><p className="auth-error" role="alert" aria-atomic="true">{error && <><span aria-hidden="true">!</span><span className="auth-error-message">{error}</span></>}</p></div>
          <button className="auth-submit" type="submit" disabled={busy} aria-busy={busy}><span>{busy ? "正在验证" : "登录"}</span></button>
          <button className="auth-guest-submit" type="button" disabled={busy} onClick={() => void guest()}><span>访客访问资产</span></button>
        </form>
        <div className="auth-card-foot"><span>{PLATFORM_BRAND.description}</span><span>{PLATFORM_BRAND.name} · NEEWER</span></div>
      </section>
    </div>
  </main>;
}
export function PermissionLocked({ title = "权限受限", description = "当前账号没有访问此页面的权限，请联系管理员加入对应分组。" }: { title?: string; description?: string }) {
  return <section className="permission-locked" role="status"><Icon name="lock" /><h1>{title}</h1><p>{description}</p></section>;
}
