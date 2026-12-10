## [LRN-20261208-001] password-visibility-icon-state

**Logged**: 2026-12-08T00:00:00+08:00
**Priority**: medium
**Status**: resolved
**Area**: frontend

### Summary
密码可见性图标应表达当前输入状态，而不是点击后的动作。

### Details
用户反馈明文状态显示带斜线眼睛、掩码状态显示睁眼图标，导致视觉语义与输入框状态相反。

### Suggested Action
密码处于掩码状态时显示带斜线眼睛，密码处于明文状态时显示睁眼图标，同时保留动态无障碍名称。

### Metadata
- Source: user_feedback
- Related Files: frontend/app/auth.tsx
- Tags: password, visibility, icon-state

### Resolution
- **Resolved**: 2026-12-08T00:00:00+08:00
- **Notes**: 已调整登录页图标状态映射。

---

## [LRN-20261210-001] password-visibility-icon-state

**Logged**: 2026-12-10T00:00:00+08:00
**Priority**: medium
**Status**: resolved
**Area**: frontend

### Summary
密码显示切换图标按当前输入状态表达，显示密码使用睁眼图标，隐藏密码使用闭眼图标。

### Details
用户明确要求传统睁眼和闭眼图标的状态映射。`showPassword === true` 对应 `eye`，`showPassword === false` 对应 `eye-closed`，按钮标签继续描述点击后的动作。

### Suggested Action
设计密码可见性图标时，同时检查状态映射和无障碍文案，避免把当前状态与点击动作混用。

### Metadata
- Source: user_feedback
- Related Files: frontend/app/auth.tsx, frontend/shared/Icon.tsx
- Tags: password, visibility, icon-state

### Resolution
- **Resolved**: 2026-12-10T00:00:00+08:00
- **Notes**: 已重绘传统睁眼和闭眼 SVG 路径并完成前端验证。

---