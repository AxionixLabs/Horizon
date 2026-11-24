export interface AccountUsernamePerson {
  name: string;
  userId?: string;
  department?: string;
  departmentPath?: readonly string[];
  jobNumber?: string;
}

const MAX_USERNAME_LENGTH = 80;

function safePart(value: string | undefined): string {
  if (!value) return "";
  return value.trim()
    .replace(/[^\p{Script=Han}A-Za-z0-9_.@·-]+/gu, "·")
    .replace(/·{2,}/gu, "·")
    .replace(/^·+|·+$/gu, "");
}

function fit(value: string): string {
  return [...value].slice(0, MAX_USERNAME_LENGTH).join("");
}

/**
 * Build the only account names that may be assigned to a personnel record.
 * The plain name is preferred; suffixes make duplicate names deterministic
 * without allowing a caller to invent an unrelated login name.
 */
export function accountUsernameCandidates(person: AccountUsernamePerson): string[] {
  const name = safePart(person.name);
  if (!name) return [];
  const suffixes = [
    safePart(person.jobNumber),
    safePart(person.departmentPath?.at(-1)),
    safePart(person.department),
    safePart(person.userId),
  ].filter(Boolean);
  return [...new Set([fit(name), ...suffixes.map(suffix => fit(`${name}·${suffix}`))])];
}

/** Select a deterministic, unused account name for the selected person. */
export function accountUsernameForPerson(person: AccountUsernamePerson, usedUsernames: Iterable<string>): string {
  const used = new Set(usedUsernames);
  const candidates = accountUsernameCandidates(person);
  if (!candidates.length) throw new Error("人员姓名无法生成登录账号");
  const firstAvailable = candidates.find(candidate => !used.has(candidate));
  if (firstAvailable) return firstAvailable;

  const base = candidates[0]!;
  for (let index = 2; index < 10_000; index += 1) {
    const suffix = `·${index}`;
    const candidate = `${[...base].slice(0, MAX_USERNAME_LENGTH - [...suffix].length).join("")}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error("无法生成唯一登录账号");
}
