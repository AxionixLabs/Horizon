import { createHash, randomUUID } from "node:crypto";
import type { PhoneLoanRepository } from "./repository.js";
import type {
  BorrowPhoneInput, CreatePhoneInput, PhoneAsset, PhoneAssetRecord, PhoneDeviceDetails, PhoneLoanDetails, PhoneLoanDeviceSnapshot,
  PhoneLoanEvent, UpdatePhoneInput,
} from "./types.js";

const DAY_MS = 86_400_000;
const shanghaiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export class PhoneLoanError extends Error {
  constructor(readonly code: "not_found" | "conflict" | "invalid", message: string) {
    super(message);
    this.name = "PhoneLoanError";
  }
}

export function phoneLoanDate(now: Date): string {
  const parts = shanghaiDate.formatToParts(now);
  const year = parts.find(part => part.type === "year")!.value.padStart(4, "0");
  const month = parts.find(part => part.type === "month")!.value;
  const day = parts.find(part => part.type === "day")!.value;
  return `${year}-${month}-${day}`;
}

export function isPhoneLoanDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function overdueDays(record: PhoneAssetRecord, date: string): number | undefined {
  if (!record.borrowerId || !record.dueDate) return undefined;
  return Math.max(0, (Date.parse(date) - Date.parse(record.dueDate)) / DAY_MS);
}

function presentAsset(record: PhoneAssetRecord, date: string): PhoneAsset {
  const count = overdueDays(record, date);
  return count === undefined ? record : { ...record, overdueDays: count };
}

function requireVersion(version: number): void {
  if (!Number.isSafeInteger(version) || version < 1) throw new PhoneLoanError("invalid", "设备版本无效");
}

function deviceDetails(input: PhoneDeviceDetails): PhoneDeviceDetails {
  const brand = input.brand.trim();
  const model = input.model.trim();
  const reminderFrequency = input.reminderFrequency;
  if (!brand || !model) throw new PhoneLoanError("invalid", "品牌和型号不能为空");
  if (reminderFrequency !== undefined && (!Number.isSafeInteger(reminderFrequency) || reminderFrequency < 0)) {
    throw new PhoneLoanError("invalid", "超期通知频率必须是非负整数");
  }
  return { brand, model, imei: input.imei, purpose: input.purpose?.trim() || undefined,
    osVersion: input.osVersion?.trim() || undefined, reminderFrequency };
}

function loanDetails(details: PhoneLoanDetails): PhoneLoanDetails {
  const userId = details.userId?.trim() || undefined;
  const borrowerId = details.borrowerId?.trim() || undefined;
  const dueDate = details.dueDate || undefined;
  const note = details.note?.trim() || undefined;
  if (Boolean(borrowerId) !== Boolean(dueDate)) throw new PhoneLoanError("invalid", "外借需同时填写借用人和预计归还日期");
  if (dueDate && !isPhoneLoanDate(dueDate)) throw new PhoneLoanError("invalid", "预计归还日期无效");
  if (!borrowerId && !userId) throw new PhoneLoanError("invalid", "组内协调需填写使用人");
  return { userId, borrowerId, dueDate, note };
}

function snapshot(record: PhoneAssetRecord, days?: number): PhoneLoanDeviceSnapshot {
  const { id, brand, model, imei, borrowerId, dueDate } = record;
  return { id, brand, model, imei, borrowerId, dueDate, overdueDays: days };
}

function overdueEvents(records: readonly PhoneAssetRecord[], date: string): PhoneLoanEvent[] {
  const devices: PhoneLoanDeviceSnapshot[] = [];
  const byBorrower = new Map<string, PhoneLoanDeviceSnapshot[]>();
  for (const record of records) {
    const { borrowerId, reminderFrequency } = record;
    if (record.status !== "borrowed" || !borrowerId || !reminderFrequency) continue;
    const days = overdueDays(record, date);
    if (days === undefined || days === 0 || days % reminderFrequency !== 0) continue;
    const device = snapshot(record, days);
    devices.push(device);
    const borrowerDevices = byBorrower.get(borrowerId) ?? [];
    borrowerDevices.push(device);
    byBorrower.set(borrowerId, borrowerDevices);
  }
  if (devices.length === 0) return [];
  const events: PhoneLoanEvent[] = [{ id: `phone-loan-overdue-group-${date}`, kind: "overdue-group", date, recipientIds: [], devices }];
  for (const [borrowerId, borrowerDevices] of byBorrower) {
    const hash = createHash("sha256").update(borrowerId).digest("hex");
    events.push({ id: `phone-loan-overdue-personal-${date}-${hash}`, kind: "overdue-personal", date,
      recipientIds: [borrowerId], devices: borrowerDevices });
  }
  return events;
}

export class PhoneLoanService {
  constructor(private readonly repository: PhoneLoanRepository, private readonly clock: () => Date = () => new Date(),
    private readonly notificationsEnabled = true) {}

  async list(): Promise<PhoneAsset[]> {
    const records = await this.repository.list();
    const date = phoneLoanDate(this.clock());
    return records.map(record => presentAsset(record, date));
  }

  async create(input: CreatePhoneInput, actorId: string): Promise<PhoneAsset> {
    const date = phoneLoanDate(this.clock());
    const { initialLoan } = input;
    const record: PhoneAssetRecord = { id: randomUUID(), version: 1, ...deviceDetails(input),
      status: initialLoan ? "borrowed" : "available", ...(initialLoan && loanDetails(initialLoan)) };
    await this.repository.create(record, { kind: initialLoan ? "import" : "create", date, actorId });
    return presentAsset(record, date);
  }

  async update(id: string, input: UpdatePhoneInput, actorId: string): Promise<PhoneAsset> {
    requireVersion(input.version);
    const date = phoneLoanDate(this.clock());
    const current = await this.requireAsset(id);
    if (current.version !== input.version) throw this.conflict();
    const details = deviceDetails(input);
    const fields = Object.keys(details) as (keyof PhoneDeviceDetails)[];
    if (fields.every(key => current[key] === details[key])) return presentAsset(current, date);
    const updated = { ...current, ...details, version: current.version + 1 };
    const saved = await this.repository.compareAndSwap(updated, input.version, { kind: "edit", date, actorId });
    if (!saved) throw this.conflict();
    return presentAsset(updated, date);
  }

  async borrow(id: string, input: BorrowPhoneInput, actorId: string): Promise<PhoneAsset> {
    requireVersion(input.version);
    const date = phoneLoanDate(this.clock());
    const current = await this.requireAsset(id);
    if (current.status !== "available" || current.version !== input.version) throw this.conflict();
    const details = loanDetails(input);
    const borrowed: PhoneAssetRecord = { ...current, ...details, status: "borrowed", version: current.version + 1 };
    const event: PhoneLoanEvent = {
      id: `phone-loan-${id}-${borrowed.version}`, kind: details.borrowerId ? "external-borrow" : "internal-transfer",
      date, recipientIds: [details.borrowerId ?? details.userId!], devices: [snapshot(borrowed)],
    };
    const saved = await this.repository.compareAndSwap(borrowed, input.version, { kind: "borrow", date, actorId },
      this.notificationsEnabled ? event : undefined);
    if (!saved) throw this.conflict();
    return presentAsset(borrowed, date);
  }

  async return(id: string, version: number, actorId: string): Promise<PhoneAsset> {
    requireVersion(version);
    const date = phoneLoanDate(this.clock());
    const current = await this.requireAsset(id);
    if (await this.isRepeatedReturn(current, version)) return current;
    if (current.status !== "borrowed" || current.version !== version) throw this.conflict();
    const { userId, borrowerId, dueDate, note, ...rest } = current;
    const returned: PhoneAssetRecord = { ...rest, status: "available", version: current.version + 1 };
    const recipientIds = [...new Set([userId, borrowerId].filter((value): value is string => value !== undefined))];
    const event: PhoneLoanEvent = { id: `phone-loan-${id}-${returned.version}`, kind: "return",
      date, recipientIds, devices: [snapshot(current)] };
    const saved = await this.repository.compareAndSwap(returned, version, { kind: "return", date, actorId },
      this.notificationsEnabled ? event : undefined);
    if (saved) return returned;
    const previous = await this.requireAsset(id);
    if (await this.isRepeatedReturn(previous, version)) return previous;
    throw this.conflict();
  }

  scheduleReminders(date: string): Promise<number> {
    if (!isPhoneLoanDate(date)) throw new PhoneLoanError("invalid", "超期检查日期无效");
    return this.repository.freezeReminders(date, records => overdueEvents(records, date));
  }

  pending(): Promise<PhoneLoanEvent[]> {
    return this.repository.pending();
  }

  markDispatched(id: string): Promise<void> {
    return this.repository.markDispatched(id);
  }

  private async requireAsset(id: string): Promise<PhoneAssetRecord> {
    const record = await this.repository.read(id);
    if (!record) throw new PhoneLoanError("not_found", "设备不存在");
    return record;
  }

  private conflict(): PhoneLoanError {
    return new PhoneLoanError("conflict", "设备状态已变化，请刷新后重试");
  }

  private async isRepeatedReturn(current: PhoneAssetRecord, version: number): Promise<boolean> {
    return current.status === "available" && (current.version === version || current.version === version + 1)
      && await this.repository.wasReturn(current.id, current.version);
  }
}
