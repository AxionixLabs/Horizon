import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CHINA_CALENDAR, isWorkday, loadCalendar, type WorkCalendar } from "../integrations/work-calendar.js";

const SOURCE = "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/";
const DAY_MS = 86_400_000;
const HOLIDAYS = ["元旦", "春节", "清明节", "劳动节", "端午节", "中秋节", "国庆节"];
interface HolidayDocument {
  year: number;
  papers: string[];
  days: Array<{ name: string; date: string; isOffDay: boolean }>;
}
interface CachedCalendar { fetchedAt: number; document: HolidayDocument }

export function parseHolidayDocument(value: unknown, year: number): HolidayDocument {
  const doc = value as HolidayDocument | null;
  if (!doc || doc.year !== year || !Array.isArray(doc.papers) || !doc.papers.length
    || !Array.isArray(doc.days) || !doc.days.length) throw new Error(`Calendar ${year} is unpublished or incomplete`);
  if (!doc.papers.every((paper) => {
    try { const url = new URL(paper); return url.protocol === "https:" && (url.hostname === "www.gov.cn" || url.hostname.endsWith(".gov.cn")); }
    catch { return false; }
  })) throw new Error(`Calendar ${year} has no valid government source`);
  const dates = new Set<string>();
  for (const day of doc.days) {
    if (!day || typeof day.name !== "string" || typeof day.date !== "string" || typeof day.isOffDay !== "boolean"
      || dates.has(day.date)) throw new Error(`Invalid calendar ${year} entry`);
    // A January holiday in next year's announcement may adjust this December.
    isWorkday(day.date, { years: [year - 1, year, year + 1], holidays: [], workdays: [] });
    dates.add(day.date);
  }
  if (!HOLIDAYS.every((name) => doc.days.some((day) => day.name === name && day.isOffDay))) {
    throw new Error(`Calendar ${year} does not contain a complete annual announcement`);
  }
  return doc;
}

/** Automatically follows published annual schedules, with a durable last-known-good cache. */
export class CalendarProvider {
  private readonly cached = new Map<number, CachedCalendar>();
  private readonly pending = new Map<number, Promise<WorkCalendar>>();
  private readonly errors = new Map<number, string>();
  private readonly attempted = new Map<number, number>();
  private readonly lifetime = new AbortController();
  private custom?: WorkCalendar;

  constructor(private readonly options: { file?: string; cacheDir?: string } = {},
    private readonly request: typeof fetch = fetch, private readonly clock: () => number = Date.now) {}

  status() {
    return { mode: this.options.file ? "file" : "automatic", source: this.options.file ? "custom" : "holiday-cn",
      years: this.custom?.years ?? [...new Set([...CHINA_CALENDAR.years, ...this.cached.keys()])].sort(),
      errors: Object.fromEntries(this.errors) };
  }

  private async read(year: number): Promise<CachedCalendar | undefined> {
    if (this.cached.has(year)) return this.cached.get(year);
    try {
      const value = JSON.parse(await readFile(join(this.options.cacheDir || ".artifacts/calendars", `${year}.json`), "utf8")) as CachedCalendar;
      if (!Number.isFinite(value.fetchedAt) || value.fetchedAt < 0 || value.fetchedAt > this.clock()) throw new Error("Invalid calendar cache timestamp");
      const cached = { fetchedAt: value.fetchedAt, document: parseHolidayDocument(value.document, year) };
      this.cached.set(year, cached);
      return cached;
    } catch { return undefined; }
  }

  private async write(year: number, value: CachedCalendar): Promise<void> {
    const directory = this.options.cacheDir || ".artifacts/calendars";
    const temporary = join(directory, `${year}-${randomUUID()}.tmp`);
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(temporary, JSON.stringify(value), "utf8");
      await rename(temporary, join(directory, `${year}.json`));
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined);
      console.error(JSON.stringify({ event: "qa-report.calendar.cache-write-failed", year }));
    }
  }

  private async document(year: number): Promise<HolidayDocument | undefined> {
    const cached = await this.read(year);
    if (cached && this.clock() - cached.fetchedAt < DAY_MS) return cached.document;
    if (this.clock() - (this.attempted.get(year) ?? -Infinity) < 60_000) return cached?.document;
    this.attempted.set(year, this.clock());
    try {
      const response = await this.request(`${SOURCE}${year}.json`, {
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(10_000)]), redirect: "error",
      });
      if (!response.ok) throw new Error(`Calendar source HTTP ${response.status}`);
      const document = parseHolidayDocument(await response.json(), year);
      const value = { fetchedAt: this.clock(), document };
      this.cached.set(year, value);
      this.errors.delete(year);
      await this.write(year, value);
      return document;
    } catch (error) {
      this.errors.set(year, error instanceof Error ? error.message : "Calendar source unavailable");
      return cached?.document;
    }
  }

  async forYear(year: number): Promise<WorkCalendar> {
    this.lifetime.signal.throwIfAborted();
    if (!Number.isInteger(year) || year < 2026 || year > 2100) throw new Error("Invalid calendar year");
    const pending = this.pending.get(year);
    if (pending) return pending;
    const operation = this.resolve(year).finally(() => this.pending.delete(year));
    this.pending.set(year, operation);
    return operation;
  }

  async close(): Promise<void> {
    this.lifetime.abort();
    await Promise.allSettled(this.pending.values());
  }

  private async resolve(year: number): Promise<WorkCalendar> {
    if (this.options.file) {
      this.custom = await loadCalendar(this.options.file);
      if (!this.custom.years.includes(year)) throw new Error(`Custom calendar does not cover ${year}`);
      return this.custom;
    }
    const [current, next] = await Promise.all([this.document(year), this.document(year + 1)]);
    const builtin = CHINA_CALENDAR.years.includes(year) ? CHINA_CALENDAR : undefined;
    if (!current && !builtin) throw new Error(`No published or cached workday calendar for ${year}`);
    const days = new Map<string, boolean>();
    if (!current && builtin) {
      for (const date of builtin.holidays) days.set(date, true);
      for (const date of builtin.workdays) days.set(date, false);
    }
    for (const document of [current, next]) {
      for (const day of document?.days ?? []) {
        if (day.date.startsWith(`${year}-`)) days.set(day.date, day.isOffDay);
      }
    }
    return { years: [year], holidays: [...days].filter(([, off]) => off).map(([date]) => date),
      workdays: [...days].filter(([, off]) => !off).map(([date]) => date) };
  }
}
