import { describe, it } from "node:test";
import assert from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MEMORY_TEMPLATE,
  memoryFilePath,
  readMemoryFile,
  seedMemoryFile,
} from "../memory.js";

function tempSessionsDir(): string {
  return mkdtempSync(join(tmpdir(), "openspec-agent-memory-"));
}

describe("memoryFilePath", () => {
  it("points at memory.md inside the sessions directory", () => {
    assert.strictEqual(
      memoryFilePath("/data/.pi/sessions"),
      "/data/.pi/sessions/memory.md"
    );
  });
});

describe("seedMemoryFile", () => {
  it("creates the memory file with the template when missing", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);

    const created = seedMemoryFile(path);

    assert.strictEqual(created, true);
    assert.ok(existsSync(path));
    assert.strictEqual(readFileSync(path, "utf8"), MEMORY_TEMPLATE);
  });

  it("preserves existing content and reports no creation", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);
    const existing = "# Agent Memory\n\n## issue-42\n- phase: propose\n";
    writeFileSync(path, existing, "utf8");

    const created = seedMemoryFile(path);

    assert.strictEqual(created, false);
    assert.strictEqual(readFileSync(path, "utf8"), existing);
  });

  it("creates missing parent directories", () => {
    const dir = join(tempSessionsDir(), "nested", "sessions");
    const path = memoryFilePath(dir);

    const created = seedMemoryFile(path);

    assert.strictEqual(created, true);
    assert.ok(existsSync(path));
  });

  it("seeds the reacted-identifier fields for all three comment channels", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);

    seedMemoryFile(path);
    const content = readFileSync(path, "utf8");

    assert.match(content, /last-reacted-issue-comment/);
    assert.match(content, /last-reacted-pr-comment/);
    assert.match(content, /last-reacted-pr-review-comment/);
  });

  it("documents that unknown reaction state is never assumed to mean already reacted", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);

    seedMemoryFile(path);
    const content = readFileSync(path, "utf8");

    assert.match(
      content,
      /Unknown reaction state is never assumed to mean "already reacted"/
    );
  });

  it("leaves existing entries with reacted fields unchanged", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);
    const existing = [
      "# Agent Memory",
      "",
      "## issue-42",
      "- phase: apply",
      "- last-reacted-issue-comment: 501",
      "- last-reacted-pr-comment: none",
      "- last-reacted-pr-review-comment: 3001",
      "",
    ].join("\n");
    writeFileSync(path, existing, "utf8");

    const created = seedMemoryFile(path);

    assert.strictEqual(created, false);
    assert.strictEqual(readFileSync(path, "utf8"), existing);
  });

  it("seeds the split comment and review-decision fields", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);

    seedMemoryFile(path);
    const content = readFileSync(path, "utf8");

    assert.match(content, /last-processed-issue-comment/);
    assert.match(content, /last-processed-pr-comment/);
    assert.match(content, /last-processed-pr-review-comment/);
    assert.match(content, /last-review-decision/);
    assert.doesNotMatch(content, /last-processed-comment:/);
  });
});

describe("readMemoryFile", () => {
  it("returns null when the memory file does not exist", () => {
    const dir = tempSessionsDir();
    assert.strictEqual(readMemoryFile(memoryFilePath(dir)), null);
  });

  it("returns the file contents when it exists", () => {
    const dir = tempSessionsDir();
    const path = memoryFilePath(dir);
    writeFileSync(path, "content", "utf8");

    assert.strictEqual(readMemoryFile(path), "content");
  });
});
