import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { accountRoleOptions, type PlatformAccount } from "../../app/account-types.js";

export interface PersonnelEntry {
  key: string;
  name: string;
  department: string;
  person?: TestPersonnel;
  account?: PlatformAccount;
}

export function personnelDepartment(person: TestPersonnel): string {
  return person.departmentPath?.length ? person.departmentPath.join(" / ") : person.department?.trim() || "未分配部门";
}

export function accountRole(account: PlatformAccount) {
  return [...accountRoleOptions].reverse().find(role => account.roles.includes(role.value)) ?? accountRoleOptions[0];
}

/** Join by DingTalk identity only. Same-name people must stay independent. */
export function personnelEntries(people: TestPersonnel[], accounts: PlatformAccount[]): PersonnelEntry[] {
  const byIdentity = new Map(accounts.filter(account => account.personnelUserId).map(account => [account.personnelUserId!, account]));
  const matched = new Set<string>();
  const entries: PersonnelEntry[] = people.map(person => {
    const account = person.userId ? byIdentity.get(person.userId) : undefined;
    if (account) matched.add(account.id);
    return { key: `person:${person.id}`, name: person.name, department: personnelDepartment(person), person, account };
  });
  for (const account of accounts) {
    if (!matched.has(account.id)) entries.push({ key: `account:${account.id}`, name: account.displayName, department: account.personnelUserId ? "未绑定人员" : "系统账号", account });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.key.localeCompare(b.key));
}
