import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { FileLogSubmissionRepository, InvalidLogSubmissionRecord }
  from "../../src/zentao-bugs-events/submission-repository.js";
import type { LogSubmissionRecord } from "../../src/zentao-bugs-events/types.js";

function record(status: LogSubmissionRecord["status"], fill: number): LogSubmissionRecord {
  const bytes = Buffer.alloc(2 * 1024 * 1024, fill);
  return {
    submissionId: "atomic-submission", receivedAt: "2026-11-04T08:00:00.000Z", sha256: "input-sha256",
    source: { productID: 1, submissionSource: "manual_review", severity: 3, pri: 3 },
    attachments: [{ category: "log", fileName: "phone.log", mediaType: "text/plain",
      contentBase64: bytes.toString("base64"), size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex") }],
    status,
    ...(status === "analyzing" ? { startedAt: "2026-11-04T08:00:01.000Z" } : {}),
  };
}

async function temporary(action: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "relayhub-zentao-submissions-"));
  try { await action(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

describe("file log submission repository", () => {
  it("publishes initial and replacement records atomically while readers poll", async () => temporary(async directory => {
    const repository = new FileLogSubmissionRepository(directory);
    const initial = record("queued", 0x61);
    let saving = true;
    const save = repository.save(initial).finally(() => { saving = false; });
    while (saving) {
      const observed = await repository.read(initial.submissionId);
      if (observed) assert.equal(observed.attachments[0]?.sha256, initial.attachments[0]?.sha256);
    }
    assert.equal(await save, true);
    assert.equal(await repository.save(initial), false);

    const replacement = record("analyzing", 0x62);
    let replacing = true;
    const replace = repository.replace(replacement).finally(() => { replacing = false; });
    while (replacing) {
      const observed = await repository.read(initial.submissionId);
      assert.ok(observed);
      assert.ok([initial.attachments[0]?.sha256, replacement.attachments[0]?.sha256]
        .includes(observed.attachments[0]?.sha256));
    }
    await replace;

    assert.equal((await repository.read(initial.submissionId))?.status, "analyzing");
    assert.equal(await repository.count(), 1);
    assert.equal((await readdir(directory)).some(name => name.endsWith(".tmp")), false);
  }));

  it("reports incomplete and mismatched records without exposing JSON parser errors", async () => temporary(async directory => {
    const repository = new FileLogSubmissionRepository(directory);
    const submissionId = "broken-submission";
    const name = createHash("sha256").update(submissionId, "utf8").digest("hex") + ".json";
    await writeFile(join(directory, name), "{\"submissionId\":", "utf8");

    await assert.rejects(repository.read(submissionId), InvalidLogSubmissionRecord);
    await writeFile(join(directory, name), JSON.stringify({ submissionId: "different" }), "utf8");
    await assert.rejects(repository.read(submissionId), InvalidLogSubmissionRecord);
  }));
});
