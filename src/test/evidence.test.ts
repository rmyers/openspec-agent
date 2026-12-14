import { describe, it } from "node:test";
import assert from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildEvidenceQuery,
  parseEvidenceResponse,
  mergeBranchEvidence,
  readEvidenceFile,
  writeEvidenceFile,
  EVIDENCE_VERSION,
  type Evidence,
  type EvidenceFile,
} from "../evidence.js";

describe("buildEvidenceQuery", () => {
  it("selects the evidence fields and nothing else", () => {
    const query = buildEvidenceQuery();
    assert.match(query, /databaseId/);
    assert.match(query, /reviewDecision/);
    assert.match(query, /headRefOid/);
    assert.match(query, /headRefName/);
    assert.match(query, /labels\(first: 20\)/);
    assert.match(query, /comments\(last: 50\)/);
    assert.match(query, /refs\(refPrefix: "refs\/heads\/issue-"/);
    assert.match(query, /states: \[OPEN, MERGED\]/);
  });

  it("never requests comment or issue bodies", () => {
    const query = buildEvidenceQuery();
    assert.doesNotMatch(query, /body/);
  });

  it("uses owner and name variables", () => {
    const query = buildEvidenceQuery();
    assert.match(query, /\$owner: String!/);
    assert.match(query, /\$name: String!/);
  });
});

function evidenceResponse(overrides: {
  issues?: unknown[];
  pullRequests?: unknown[];
  refs?: unknown[];
}): unknown {
  return {
    data: {
      repository: {
        issues: { nodes: overrides.issues ?? [] },
        pullRequests: { nodes: overrides.pullRequests ?? [] },
        refs: { nodes: overrides.refs ?? [] },
      },
    },
  };
}

describe("parseEvidenceResponse", () => {
  it("parses in-scope issues, PRs, refs, and comments", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: {
              nodes: [
                {
                  databaseId: 1001,
                  author: { login: "openspec-bot" },
                  createdAt: "2026-12-01T10:00:00Z",
                },
              ],
            },
          },
        ],
        pullRequests: [
          {
            number: 7,
            state: "OPEN",
            merged: false,
            reviewDecision: "APPROVED",
            headRefName: "issue-42",
            headRefOid: "abc123",
            comments: {
              nodes: [
                {
                  databaseId: 2001,
                  author: { login: "alice" },
                  createdAt: "2026-12-03T08:00:00Z",
                },
              ],
            },
          },
        ],
        refs: [{ name: "refs/heads/issue-42", target: { oid: "def456" } }],
      })
    );

    assert.strictEqual(evidence.version, EVIDENCE_VERSION);
    const issue = evidence.issues["42"];
    assert.ok(issue);
    assert.deepStrictEqual(issue.labels, ["agent"]);
    assert.deepStrictEqual(issue.comments, [
      { id: 1001, author: "openspec-bot", createdAt: "2026-12-01T10:00:00Z" },
    ]);
    assert.deepStrictEqual(issue.prComments, [
      { id: 2001, author: "alice", createdAt: "2026-12-03T08:00:00Z" },
    ]);
    assert.deepStrictEqual(issue.branch, {
      localSha: null,
      remoteSha: "def456",
      lastStatus: null,
    });
    assert.deepStrictEqual(issue.pr, {
      number: 7,
      state: "OPEN",
      merged: false,
      reviewDecision: "APPROVED",
      headRefName: "issue-42",
      headSha: "abc123",
      comments: [
        { id: 2001, author: "alice", createdAt: "2026-12-03T08:00:00Z" },
      ],
    });
  });

  it("matches PRs to issues by head branch name only", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: { nodes: [] },
          },
        ],
        pullRequests: [
          {
            number: 7,
            state: "OPEN",
            merged: false,
            reviewDecision: null,
            headRefName: "issue-99",
            headRefOid: "abc123",
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.strictEqual(evidence.issues["42"].pr, null);
    assert.deepStrictEqual(evidence.issues["42"].prComments, []);
  });

  it("drops out-of-scope issues", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 43,
            labels: { nodes: [{ name: "bug" }] },
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.deepStrictEqual(evidence.issues, {});
  });

  it("keeps legacy agent:* labels in scope", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 44,
            labels: { nodes: [{ name: "agent:propose" }] },
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.ok(evidence.issues["44"]);
  });

  it("handles null comment authors", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: {
              nodes: [
                { databaseId: 1001, author: null, createdAt: "2026-12-01T10:00:00Z" },
              ],
            },
          },
        ],
      })
    );
    assert.deepStrictEqual(evidence.issues["42"].comments, [
      { id: 1001, author: "", createdAt: "2026-12-01T10:00:00Z" },
    ]);
  });

  it("handles missing PRs, branches, and reviews", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: { nodes: [] },
          },
        ],
      })
    );
    const issue = evidence.issues["42"];
    assert.strictEqual(issue.pr, null);
    assert.deepStrictEqual(issue.prComments, []);
    assert.deepStrictEqual(issue.branch, {
      localSha: null,
      remoteSha: null,
      lastStatus: null,
    });
  });

  it("defaults a missing reviewDecision to null", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: { nodes: [] },
          },
        ],
        pullRequests: [
          {
            number: 7,
            state: "OPEN",
            merged: false,
            headRefName: "issue-42",
            headRefOid: "abc123",
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.strictEqual(evidence.issues["42"].pr?.reviewDecision, null);
  });

  it("throws when the response carries no repository data", () => {
    assert.throws(
      () => parseEvidenceResponse({ errors: [{ message: "boom" }] }),
      /no repository data/
    );
    assert.throws(() => parseEvidenceResponse({}), /no repository data/);
  });

  it("skips malformed nodes", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [
          { labels: { nodes: [{ name: "agent" }] }, comments: { nodes: [] } },
          {
            number: 42,
            labels: { nodes: [{ name: "agent" }] },
            comments: {
              nodes: [
                { author: { login: "alice" }, createdAt: "2026-12-01T10:00:00Z" },
                { databaseId: 1002, author: { login: "bob" }, createdAt: "x" },
              ],
            },
          },
        ],
      })
    );
    assert.deepStrictEqual(evidence.issues["42"].comments, [
      { id: 1002, author: "bob", createdAt: "x" },
    ]);
  });
});

function evidenceWithIssue(): Evidence {
  return {
    version: EVIDENCE_VERSION,
    issues: {
      "42": {
        labels: ["agent"],
        comments: [],
        prComments: [],
        branch: { localSha: null, remoteSha: null, lastStatus: null },
        pr: null,
      },
    },
  };
}

describe("mergeBranchEvidence", () => {
  it("folds local shas and status tags into the evidence", () => {
    const evidence = mergeBranchEvidence(evidenceWithIssue(), {
      42: {
        exists: true,
        localSha: "aaa",
        remoteSha: "bbb",
        lastStatus: "proposed",
      },
    });
    assert.deepStrictEqual(evidence.issues["42"].branch, {
      localSha: "aaa",
      remoteSha: "bbb",
      lastStatus: "proposed",
    });
  });

  it("prefers the GraphQL ref sha over the remote-tracking ref", () => {
    const evidence = evidenceWithIssue();
    evidence.issues["42"].branch.remoteSha = "graphql";
    mergeBranchEvidence(evidence, {
      42: { exists: true, localSha: "aaa", remoteSha: "tracking", lastStatus: null },
    });
    assert.strictEqual(evidence.issues["42"].branch.remoteSha, "graphql");
  });

  it("leaves issues without local branch evidence untouched", () => {
    const evidence = mergeBranchEvidence(evidenceWithIssue(), {});
    assert.deepStrictEqual(evidence.issues["42"].branch, {
      localSha: null,
      remoteSha: null,
      lastStatus: null,
    });
  });
});

describe("evidence file persistence", () => {
  function tempPath(): { path: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), "openspec-agent-evidence-"));
    return {
      path: join(dir, "evidence.json"),
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  }

  it("round-trips evidence through write and read", () => {
    const { path, cleanup } = tempPath();
    try {
      const evidence = evidenceWithIssue();
      writeEvidenceFile(path, evidence);
      const read = readEvidenceFile(path);
      assert.deepStrictEqual(read, {
        version: EVIDENCE_VERSION,
        issues: evidence.issues,
      });
    } finally {
      cleanup();
    }
  });

  it("returns null when the file is missing", () => {
    const { path, cleanup } = tempPath();
    try {
      assert.strictEqual(readEvidenceFile(path), null);
    } finally {
      cleanup();
    }
  });

  it("returns null when the file is corrupt", () => {
    const { path, cleanup } = tempPath();
    try {
      writeFileSync(path, "{ not json", "utf8");
      assert.strictEqual(readEvidenceFile(path), null);
      writeFileSync(path, "[1,2,3]", "utf8");
      assert.strictEqual(readEvidenceFile(path), null);
      writeFileSync(path, "null", "utf8");
      assert.strictEqual(readEvidenceFile(path), null);
    } finally {
      cleanup();
    }
  });

  it("drops manager signals when the system rewrites the file", () => {
    const { path, cleanup } = tempPath();
    try {
      const withSignals: EvidenceFile = {
        ...evidenceWithIssue(),
        signals: { "42": "worker failed; retry owed" },
      };
      writeFileSync(path, JSON.stringify(withSignals), "utf8");
      const fresh = evidenceWithIssue();
      writeEvidenceFile(path, fresh);
      const read = readEvidenceFile(path);
      assert.ok(read);
      assert.strictEqual(read.signals, undefined);
      assert.deepStrictEqual(read.issues, fresh.issues);
    } finally {
      cleanup();
    }
  });

  it("reads manager signals back when present", () => {
    const { path, cleanup } = tempPath();
    try {
      const withSignals: EvidenceFile = {
        ...evidenceWithIssue(),
        signals: { "42": "apply intent awaiting proposal" },
      };
      writeFileSync(path, JSON.stringify(withSignals), "utf8");
      const read = readEvidenceFile(path);
      assert.deepStrictEqual(read?.signals, {
        "42": "apply intent awaiting proposal",
      });
    } finally {
      cleanup();
    }
  });

  it("creates missing parent directories on write", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-agent-evidence-"));
    try {
      const path = join(dir, "nested", "sessions", "evidence.json");
      writeEvidenceFile(path, evidenceWithIssue());
      assert.ok(readEvidenceFile(path));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
