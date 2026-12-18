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
- last-processed-issue-comment: GitHub comment id (preferred) or timestamp of
  the newest maintainer issue comment already processed, or "none"
- last-processed-pr-comment: GitHub comment id (preferred) or timestamp of the
  newest maintainer pull request comment already processed, or "none"
- last-processed-pr-review-comment: GitHub comment id (preferred) or timestamp
  of the newest maintainer inline pull request review comment already processed,
  or "none"
- last-reacted-issue-comment: GitHub comment id of the newest maintainer issue
  comment the agent has already acknowledged with a \`:eyes\: reaction, or
  "none"
- last-reacted-pr-comment: GitHub comment id of the newest maintainer pull
  request conversation comment the agent has already acknowledged with a
  \`:eyes\: reaction, or "none"
- last-reacted-pr-review-comment: GitHub comment id of the newest maintainer
  inline pull request review comment (or review id for a change-requesting
  review) the agent has already acknowledged with a \`:eyes\: reaction, or
  "none"
- Unknown reaction state is never assumed to mean "already reacted": a missing
  or "none" reacted field means the agent has no record of reacting, so the
  identifier is not treated as acknowledged
- last-review-decision: APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | none
  — the pull request review decision already processed for this issue
- cleanup: post-merge cleanup state — "complete" when the local branch and
  session directory are gone, a description of what remains when cleanup is
  partially done (the next cycle finishes it), or "none"
- pending: agent-side work awaiting completion (a failed worker task, an
  unfinished retry), or "none" — maintainer-side steps such as review are
  never pending and never justify delegating work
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

// cleanupRecordedComplete reports whether the memory file records post-merge
// cleanup for the given issue as complete: the issue's `## issue-<n>` entry
// carries a `- cleanup: complete` field. Partial cleanup records (any other
// value), missing entries, and missing or malformed memory all return false,
// so the issue keeps its cleanup target until a later cycle records
// completion. Kept pure so it can be unit-tested.
export function cleanupRecordedComplete(
  memory: string | null,
  issueNumber: number
): boolean {
  if (!memory) {
    return false;
  }
  const heading = `## issue-${issueNumber}`;
  let inSection = false;
  for (const rawLine of memory.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("## ")) {
      inSection = line === heading;
      continue;
    }
    if (inSection && /^-\s*cleanup:\s*complete\s*$/i.test(line)) {
      return true;
    }
  }
  return false;
}
