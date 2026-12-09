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
