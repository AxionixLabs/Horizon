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
  { value: "member", label: "普通人员", iconName: "user" },
  { value: "admin", label: "管理员", iconName: "shield" },
  { value: "super_admin", label: "超级管理员", iconName: "crown" },
] as const;
