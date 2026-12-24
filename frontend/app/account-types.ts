export interface PlatformAccount {
  id: string;
  username: string;
  displayName: string;
  roles: string[];
  active: boolean;
  personnelUserId?: string;
  passwordVersion: number;
  passwordChangeRequired: boolean;
}

export const accountRoleOptions = [
  { value: "member", label: "成员", iconName: "user" },
  { value: "guest", label: "访客", iconName: "eye" },
  { value: "admin", label: "管理员", iconName: "shield" },
  { value: "super_admin", label: "超级管理员", iconName: "crown" },
] as const;
