import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { CalendarProvider, parseHolidayDocument } from "../../src/reporting/calendar-provider.js";
import { isWorkday } from "../../src/reporting/calendar.js";

// Synthetic schedules to exercise cross-year behavior, not actual 2027/2028 dates.
function document(year: number) {
  return { year, papers: [`https://www.gov.cn/test-announcement-${year}.htm`], days: [
    ...["元旦", "春节", "清明节", "劳动节", "端午节", "中秋节", "国庆节"].map((name, index) =>
      ({ name, date: `${year}-${String(index + 1).padStart(2, "0")}-01`, isOffDay: true })),
    { name: "元旦", date: `${year}-01-03`, isOffDay: false },
  ] };
}

async function temporary(action: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "relayhub-calendar-auto-"));
  try { await action(directory); }
  finally {
    assert(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  }
}

describe("automatic workday calendars", () => {
  it("fetches current and next years, applies next year's December adjustments and caches across restarts", async () => {
    await temporary(async (cacheDir) => {
      let calls = 0;
      let now = Date.parse("2026-12-01T00:00:00Z");
      const request: typeof fetch = async (input) => {
        calls++;
        const year = Number(String(input).match(/(\d{4})\.json$/)![1]);
        const value = document(year);
        value.days.push({ name: "元旦", date: `${year - 1}-12-31`, isOffDay: true });
        return Response.json(value);
      };
      const provider = new CalendarProvider({ cacheDir }, request, () => now);
      const [first, concurrent] = await Promise.all([provider.forYear(2026), provider.forYear(2026)]);
      assert.deepEqual(first, concurrent);
      assert.equal(calls, 2);
      assert.equal(isWorkday("2026-12-31", first), false);
      await provider.forYear(2026);
      assert.equal(calls, 2);
      const restartRequests: string[] = [];
      const restarted = new CalendarProvider({ cacheDir }, async (input) => {
        restartRequests.push(String(input));
        return new Response("", { status: 404 });
      }, () => now);
      assert.equal(isWorkday("2027-01-03", await restarted.forYear(2027)), true);
      assert.deepEqual(restartRequests, ["https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/2028.json"]);
      // An unpublished 2028 cache miss cannot prevent use of the complete cached 2027 calendar.
      assert(restarted.status().years.includes(2027));
      now += 86_400_001;
      await provider.forYear(2026);
      assert.equal(calls, 4);
      assert(JSON.parse(await readFile(join(cacheDir, "2027.json"), "utf8")).document.papers.length);
    });
  });

  it("rejects unpublished placeholders and switches automatically once a complete annual schedule appears", async () => {
    await temporary(async (cacheDir) => {
      let published = false;
      let time = Date.parse("2026-10-01T00:00:00Z");
      const provider = new CalendarProvider({ cacheDir }, async (input) => {
        const year = Number(String(input).match(/(\d{4})\.json$/)![1]);
        return Response.json(published ? document(year) : { year, papers: [], days: [] });
      }, () => time);
      assert.equal(isWorkday("2026-10-01", await provider.forYear(2026)), false);
      await assert.rejects(provider.forYear(2027), /No published or cached/);
      assert.match(provider.status().errors[2027]!, /unpublished/);
      published = true;
      time += 60_001;
      assert.equal(isWorkday("2027-01-01", await provider.forYear(2027)), false);
      assert.equal(provider.status().errors[2027], undefined);
    });
  });

  it("uses last-known-good data during outages and recovers from a corrupted disk cache", async () => {
    await temporary(async (cacheDir) => {
      const fetchedAt = Date.parse("2026-12-01T00:00:00Z");
      await writeFile(join(cacheDir, "2027.json"), JSON.stringify({ fetchedAt, document: document(2027) }));
      await writeFile(join(cacheDir, "2028.json"), "broken JSON");
      const offline = new CalendarProvider({ cacheDir }, async () => { throw new Error("offline"); }, () => fetchedAt + 2 * 86_400_000);
      assert.equal(isWorkday("2027-01-01", await offline.forYear(2027)), false);
      assert.equal(offline.status().errors[2027], "offline");
      const recovered = new CalendarProvider({ cacheDir }, async () => Response.json(document(2028)), () => fetchedAt);
      assert.equal(isWorkday("2028-01-01", await recovered.forYear(2028)), false);
      const unknown = new CalendarProvider({ cacheDir }, async () => new Response("", { status: 404 }), () => fetchedAt);
      await assert.rejects(unknown.forYear(2029), /No published or cached/);
      await assert.rejects(unknown.forYear(0), /Invalid calendar year/);
    });
  });

  it("keeps valid fetched data in memory when the disk cache is unwritable", async () => {
    await temporary(async (directory) => {
      const cacheDir = join(directory, "not-a-directory");
      await writeFile(cacheDir, "occupied");
      const provider = new CalendarProvider({ cacheDir }, async (input) =>
        Response.json(document(Number(String(input).match(/(\d{4})\.json$/)![1]))));
      assert.equal(isWorkday("2027-01-01", await provider.forYear(2027)), false);
    });
  });

  it("rejects incomplete, conflicting or unsourced remote schedules instead of treating them as weekdays", () => {
    const valid = document(2027);
    for (const value of [null, { ...valid, year: 2028 }, { ...valid, papers: [] }, { ...valid, days: [] },
      { ...valid, papers: ["https://example.com/announcement"] }, { ...valid, papers: ["invalid"] },
      { ...valid, days: [valid.days[0]] }, { ...valid, days: [...valid.days, valid.days[0]] },
      { ...valid, days: [null] }, { ...valid, days: [{ name: "元旦", date: "2027-02-30", isOffDay: true }] }]) {
      assert.throws(() => parseHolidayDocument(value, 2027));
    }
  });

  it("reloads a custom calendar without remote fetching when administrators choose an override", async () => {
    await temporary(async (directory) => {
      const file = join(directory, "custom.json");
      await writeFile(file, JSON.stringify({ years: [2027], holidays: ["2027-01-04"], workdays: [] }));
      const provider = new CalendarProvider({ file }, async () => assert.fail("custom mode must stay offline"));
      assert.equal(isWorkday("2027-01-04", await provider.forYear(2027)), false);
      assert.equal(provider.status().mode, "file");
      await assert.rejects(provider.forYear(2028), /Custom calendar/);
      await writeFile(file, JSON.stringify({ years: [2028], holidays: ["2028-01-03"], workdays: [] }));
      assert.equal(isWorkday("2028-01-03", await provider.forYear(2028)), false);
    });
  });
});
