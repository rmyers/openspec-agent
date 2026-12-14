import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const MEMORY_FILE_NAME = "memory.md";

export const MEMORY_TEMPLATE = `# Agent Memory

Global workflow memory for the openspec-agent manager. One section per open
issue carrying an agent label. Managed by the manager agent each poll cycle;
never committed to the repository.

## Entry format

Each issue section is a level-2 heading \`## issue-<number>\` followed by these
fields:

- phase: propose | apply | archive | waiting | none
- labels: the issue's current agent labels, comma-separated
- last-processed-comment: GitHub comment id (preferred) or timestamp of the
  newest maintainer comment already processed, or "none"
- pending: agent-side work awaiting completion (a failed checkpoint, an
  unfinished retry), or "none" — maintainer-side steps such as review or
  label changes are never pending and never justify delegating work
- last-error: the most recent worker error for this issue, or "none"
- notes: free-form observations (inconsistencies, reconstruction markers)

## Issues

`;

export function memoryFilePath(sessionsDir: string): string {
  return join(sessionsDir, MEMORY_FILE_NAME);
}

export function seedMemoryFile(path: string): boolean {
  if (existsSync(path)) {
    return false;
  }
  const dir = dirname(path);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path, MEMORY_TEMPLATE, { encoding: "utf8" });
  return true;
}

export function readMemoryFile(path: string): string | null {
  if (!existsSync(path)) {
    return null;
  }
  return readFileSync(path, { encoding: "utf8" });
}
