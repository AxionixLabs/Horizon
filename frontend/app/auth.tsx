import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { requestJson } from "../shared/api.js";
import { Icon } from "../shared/Icon.js";
import securityIcon from "../assets/security.png";

export interface AuthUser { id: string; username: string; displayName: string; roles: readonly string[]; }
interface AuthSnapshot { loading: boolean; error?: string; user?: AuthUser; permissions: readonly string[]; groups: readonly string[]; }
interface AuthContextValue extends AuthSnapshot {
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  refresh(): Promise<void>;
}
const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const signedOut = { loading: false, permissions: [], groups: [] };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<AuthSnapshot>({ ...signedOut, loading: true });
  const refresh = useCallback(async () => {
    try {
      const value = await requestJson<{ user: AuthUser | null; permissions: string[]; groups: string[] }>("/api/v1/auth/me");
      if (!value || !Array.isArray(value.permissions) || !Array.isArray(value.groups) || value.user === undefined) throw new Error("认证服务返回的数据无效");
      setSnapshot({ loading: false, ...(value.user ? { user: value.user } : {}), permissions: value.permissions, groups: value.groups });
    } catch {
      setSnapshot({ ...signedOut, error: "暂时无法验证登录状态，请重试。" });
    }
  }, []);
  useEffect(() => {
    void refresh();
    const expired = () => setSnapshot(signedOut);
    window.addEventListener("relayhub:session-expired", expired);
    return () => window.removeEventListener("relayhub:session-expired", expired);
  }, [refresh]);
  const value = useMemo<AuthContextValue>(() => ({ ...snapshot, refresh,
    async login(username, password) {
      const result = await requestJson<{ user: AuthUser; permissions: string[]; groups: string[] }>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
      setSnapshot({ loading: false, ...result });
    },
    async logout() {
      await requestJson("/api/v1/auth/logout", { method: "POST" });
      setSnapshot(signedOut);
    },
    async changePassword(currentPassword, newPassword) {
      await requestJson("/api/v1/auth/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
      setSnapshot(signedOut);
    },
  }), [snapshot, refresh]);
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
  return <Fragment key={auth.user.id}>{children}</Fragment>;
}
export function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState(""), [password, setPassword] = useState(""), [showPassword, setShowPassword] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const returnTo = (() => {
    const value = new URLSearchParams(location.search).get("returnTo");
    return value && value.startsWith("/reports/qa") && !value.startsWith("//") ? value : undefined;
  })();
  return <main className="auth-page">
    <div className="auth-background" aria-hidden="true"><span className="auth-grid" /><span className="auth-orbit auth-orbit-one" /><span className="auth-orbit auth-orbit-two" /><span className="auth-signal auth-signal-one" /><span className="auth-signal auth-signal-two" /><span className="auth-signal auth-signal-three" /><span className="auth-signal-dot" /></div>
    <div className="auth-layout">
      <section className="auth-story" aria-labelledby="auth-story-title">
        <div className="auth-story-head">
          <div className="auth-brand-lockup"><img src={securityIcon} alt="" /><div><strong>RelayHub</strong><span>数据与设置中心</span></div></div>
          <span className="auth-workspace-state"><i />工作空间在线</span>
        </div>
        <div className="auth-story-copy"><p className="auth-kicker">RelayHub / NEEWER</p><h1 id="auth-story-title">工程协作空间</h1></div>
        <div className="auth-route" aria-label="工作路径：任务、验证、发布"><div className="auth-route-line"><span className="is-active" /><span className="is-active" /><span /></div><div className="auth-route-labels"><span><b>01</b>任务</span><span><b>02</b>验证</span><span><b>03</b>发布</span></div></div>
        <div className="auth-story-foot"><strong>NEEWER</strong><span>受控访问</span></div>
      </section>
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-card-top"><span className="auth-card-kicker">RelayHub / 访问入口</span><span className="auth-card-index">01</span></div>
        <div className="auth-card-heading"><h2 id="auth-title">登录</h2><p>使用平台账号</p></div>
        <form onSubmit={event => { event.preventDefault(); if (busy) return; setBusy(true); setError(""); void login(username, password).then(() => { if (returnTo) window.location.replace(returnTo); }).catch(error => setError(error instanceof Error ? error.message : "登录失败，请重试")).finally(() => setBusy(false)); }}>
          <label className="auth-field"><span>账号</span><div className="auth-input-wrap"><span className="auth-input-index" aria-hidden="true">01</span><input aria-label="账号" required autoFocus autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} /></div></label>
          <label className="auth-field"><span>密码</span><div className="auth-input-wrap"><span className="auth-input-index" aria-hidden="true">02</span><input aria-label="密码" required type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} /><button className="auth-password-toggle" type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"} onClick={() => setShowPassword(current => !current)}>{showPassword ? "隐藏" : "显示"}</button></div></label>
          {error && <p className="auth-error" role="alert"><span aria-hidden="true">!</span>{error}</p>}
          <button className="auth-submit" type="submit" disabled={busy}><span>{busy ? "正在验证" : "登录"}</span><Icon name="arrow" /></button>
        </form>
        <div className="auth-card-foot"><span>数据与设置中心</span><span>RelayHub · NEEWER</span></div>
      </section>
    </div>
  </main>;
}
export function PermissionLocked({ title = "权限受限", description = "当前账号没有访问此页面的权限，请联系管理员加入对应分组。" }: { title?: string; description?: string }) {
  return <section className="permission-locked" role="status"><Icon name="lock" /><h1>{title}</h1><p>{description}</p></section>;
}
