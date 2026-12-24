export class PhoneLoanError extends Error {
  constructor(readonly code: "not_found" | "conflict" | "invalid", message: string) {
    super(message);
    this.name = "PhoneLoanError";
  }
}

export class ImeiConflictError extends PhoneLoanError {
  constructor() {
    super("conflict", "该 IMEI 已用于其他资产，请核对后修改");
  }
}

/** 判断 PostgreSQL 唯一约束冲突，便于把并发上报转换成业务 409。 */
export function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error
    && (error as { code?: unknown }).code === "23505");
}
