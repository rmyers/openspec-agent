import { describe, it } from "node:test";
import assert from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildEvidenceQuery,
  parseEvidenceResponse,
  mergeBranchEvidence,
  evaluateGate,
  readEvidenceFile,
  writeEvidenceFile,
  EVIDENCE_VERSION,
  type Evidence,
  type EvidenceBranch,
  type EvidenceComment,
  type EvidenceFile,
  type EvidencePR,
} from "../evidence.js";

describe("buildEvidenceQuery", () => {
  it("selects the evidence fields and nothing else", () => {
    const query = buildEvidenceQuery();
    assert.match(query, /databaseId/);
    assert.match(query, /reviewDecision/);
    assert.match(query, /isDraft/);
    assert.match(query, /headRefOid/);
    assert.match(query, /headRefName/);
    assert.match(query, /labels\(first: 20\)/);
    assert.match(query, /comments\(last: 50\)/);
    assert.match(query, /reviewThreads\(last: 50\)/);
    assert.match(query, /comments\(last: 20\)/);
    assert.match(query, /refs\(refPrefix: "refs\/heads\/issue-"/);
    assert.match(query, /states: \[OPEN, CLOSED, MERGED\]/);
  });

  it("selects the CI check status of the PR head commit", () => {
    const query = buildEvidenceQuery();
    assert.match(query, /commits\(last: 1\)/);
    assert.match(query, /statusCheckRollup \{\s*state\s*\}/);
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
            isDraft: true,
            reviewDecision: "APPROVED",
            headRefName: "issue-42",
            headRefOid: "abc123",
            commits: {
              nodes: [
                { commit: { statusCheckRollup: { state: "SUCCESS" } } },
              ],
            },
            comments: {
              nodes: [
                {
                  databaseId: 2001,
                  author: { login: "alice" },
                  createdAt: "2026-12-03T08:00:00Z",
                },
              ],
            },
            reviewThreads: {
              nodes: [
                {
                  comments: {
                    nodes: [
                      {
                        databaseId: 3001,
                        author: { login: "alice" },
                        createdAt: "2026-12-03T09:00:00Z",
                      },
                    ],
                  },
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
    assert.deepStrictEqual(issue.prReviewComments, [
      { id: 3001, author: "alice", createdAt: "2026-12-03T09:00:00Z" },
    ]);
    assert.deepStrictEqual(issue.branch, {
      localSha: null,
      remoteSha: "def456",
    });
    assert.deepStrictEqual(issue.pr, {
      number: 7,
      state: "OPEN",
      merged: false,
      isDraft: true,
      reviewDecision: "APPROVED",
      checkStatus: "SUCCESS",
      headRefName: "issue-42",
      headSha: "abc123",
      comments: [
        { id: 2001, author: "alice", createdAt: "2026-12-03T08:00:00Z" },
      ],
      reviewComments: [
        { id: 3001, author: "alice", createdAt: "2026-12-03T09:00:00Z" },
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

  it("reports merged PR branches whose issues left scope", () => {
    const evidence = parseEvidenceResponse(
      evidenceResponse({
        issues: [],
        pullRequests: [
          {
            number: 7,
            state: "MERGED",
            merged: true,
            reviewDecision: null,
            headRefName: "issue-42",
            headRefOid: "abc123",
            comments: { nodes: [] },
          },
          {
            number: 8,
            state: "OPEN",
            merged: false,
            reviewDecision: null,
            headRefName: "issue-43",
            headRefOid: "def456",
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.deepStrictEqual(evidence.issues, {});
    const merged = evidence.mergedBranches?.["42"];
    assert.ok(merged);
    assert.strictEqual(merged.number, 7);
    assert.strictEqual(merged.merged, true);
    // Open PR branches are not cleanup candidates.
    assert.strictEqual(evidence.mergedBranches?.["43"], undefined);
  });

  it("does not report merged branches for in-scope issues", () => {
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
            state: "MERGED",
            merged: true,
            reviewDecision: null,
            headRefName: "issue-42",
            headRefOid: "abc123",
            comments: { nodes: [] },
          },
        ],
      })
    );
    assert.strictEqual(evidence.issues["42"].pr?.merged, true);
    assert.deepStrictEqual(evidence.mergedBranches, {});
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
    assert.strictEqual(evidence.issues["42"].pr?.isDraft, false);
    assert.strictEqual(evidence.issues["42"].pr?.checkStatus, null);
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
        branch: { localSha: null, remoteSha: null },
        pr: null,
      },
    },
  };
}

describe("mergeBranchEvidence", () => {
  it("folds local shas into the evidence", () => {
    const evidence = mergeBranchEvidence(evidenceWithIssue(), {
      42: { exists: true, localSha: "aaa", remoteSha: "bbb" },
    });
    assert.deepStrictEqual(evidence.issues["42"].branch, {
      localSha: "aaa",
      remoteSha: "bbb",
    });
  });

  it("prefers the GraphQL ref sha over the remote-tracking ref", () => {
    const evidence = evidenceWithIssue();
    evidence.issues["42"].branch.remoteSha = "graphql";
    mergeBranchEvidence(evidence, {
      42: { exists: true, localSha: "aaa", remoteSha: "tracking" },
    });
    assert.strictEqual(evidence.issues["42"].branch.remoteSha, "graphql");
  });

  it("leaves issues without local branch evidence untouched", () => {
    const evidence = mergeBranchEvidence(evidenceWithIssue(), {});
    assert.deepStrictEqual(evidence.issues["42"].branch, {
      localSha: null,
      remoteSha: null,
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

const GATE_IDENTITY = { maintainers: ["alice"], agentLogin: "openspec-bot" };

function gateEvidence(overrides: {
  labels?: string[];
  comments?: EvidenceComment[];
  prComments?: EvidenceComment[];
  prReviewComments?: EvidenceComment[];
  branch?: Partial<EvidenceBranch>;
  pr?: EvidencePR | null;
} = {}): Evidence {
  return {
    version: EVIDENCE_VERSION,
    issues: {
      "42": {
        labels: overrides.labels ?? ["agent"],
        comments: overrides.comments ?? [],
        prComments: overrides.prComments ?? [],
        prReviewComments: overrides.prReviewComments ?? [],
        branch: {
          localSha: null,
          remoteSha: null,
          ...overrides.branch,
        },
        pr: overrides.pr !== undefined ? overrides.pr : null,
      },
    },
  };
}

function gatePR(overrides: Partial<EvidencePR> = {}): EvidencePR {
  return {
    number: 7,
    state: "OPEN",
    merged: false,
    isDraft: false,
    reviewDecision: null,
    checkStatus: null,
    headRefName: "issue-42",
    headSha: "abc123",
    comments: [],
    ...overrides,
  };
}

function issueComment(id: number, author: string): EvidenceComment {
  return { id, author, createdAt: "2026-12-01T10:00:00Z" };
}

describe("evaluateGate", () => {
  it("fires when the previous evidence is missing (bootstrap)", () => {
    const decision = evaluateGate(null, gateEvidence(), GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /bootstrap/);
  });

  it("fires when the previous evidence version is incompatible", () => {
    const previous: EvidenceFile = { ...gateEvidence(), version: 1 };
    const decision = evaluateGate(previous, gateEvidence(), GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /version/);
  });

  it("does not fire when nothing changed", () => {
    const evidence = gateEvidence();
    const decision = evaluateGate(evidence, gateEvidence(), GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
    assert.deepStrictEqual(decision.reasons, []);
  });

  it("fires when an in-scope issue is added", () => {
    const fresh = gateEvidence();
    fresh.issues["43"] = { ...fresh.issues["42"] };
    const decision = evaluateGate(gateEvidence(), fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /#43 entered scope/);
  });

  it("fires when an in-scope issue is removed", () => {
    const decision = evaluateGate(
      gateEvidence(),
      { version: EVIDENCE_VERSION, issues: {} },
      GATE_IDENTITY
    );
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /#42 left scope/);
  });

  it("fires on a new maintainer issue comment", () => {
    const previous = gateEvidence({ comments: [issueComment(1001, "openspec-bot")] });
    const fresh = gateEvidence({
      comments: [issueComment(1001, "openspec-bot"), issueComment(1002, "alice")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /maintainer comment 1002 on issue #42/);
  });

  it("does not fire on the agent's own new comments", () => {
    const previous = gateEvidence({ comments: [] });
    const fresh = gateEvidence({
      comments: [issueComment(1001, "openspec-bot"), issueComment(1002, "openspec-bot")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("does not fire on non-maintainer comments", () => {
    const previous = gateEvidence({ comments: [] });
    const fresh = gateEvidence({ comments: [issueComment(1001, "charlie")] });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("treats the agent account as agent even when listed as maintainer", () => {
    const previous = gateEvidence({ comments: [] });
    const fresh = gateEvidence({ comments: [issueComment(1001, "openspec-bot")] });
    const decision = evaluateGate(previous, fresh, {
      maintainers: ["alice", "openspec-bot"],
      agentLogin: "openspec-bot",
    });
    assert.strictEqual(decision.fire, false);
  });

  it("fires on a new maintainer PR comment", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({
      pr: gatePR({ comments: [issueComment(2001, "alice")] }),
      prComments: [issueComment(2001, "alice")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /maintainer comment 2001 on the PR/);
  });

  it("does not fire on a new agent PR comment", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({
      pr: gatePR({ comments: [issueComment(2001, "openspec-bot")] }),
      prComments: [issueComment(2001, "openspec-bot")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("fires on a new maintainer inline review comment", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({
      pr: gatePR({ reviewComments: [issueComment(3001, "alice")] }),
      prReviewComments: [issueComment(3001, "alice")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(
      decision.reasons.join("; "),
      /maintainer review comment 3001 on the PR/
    );
  });

  it("does not fire on a new agent inline review comment", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({
      pr: gatePR({ reviewComments: [issueComment(3001, "openspec-bot")] }),
      prReviewComments: [issueComment(3001, "openspec-bot")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("does not fire when an inline review comment is unchanged", () => {
    const previous = gateEvidence({
      pr: gatePR(),
      prReviewComments: [issueComment(3001, "alice")],
    });
    const fresh = gateEvidence({
      pr: gatePR(),
      prReviewComments: [issueComment(3001, "alice")],
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("fires when the review decision changes to APPROVED", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({ pr: gatePR({ reviewDecision: "APPROVED" }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /review decision.*none to APPROVED/);
  });

  it("fires when the review decision changes away from APPROVED", () => {
    const previous = gateEvidence({ pr: gatePR({ reviewDecision: "APPROVED" }) });
    const fresh = gateEvidence({ pr: gatePR({ reviewDecision: "CHANGES_REQUESTED" }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
  });

  it("does not fire when the review decision is unchanged", () => {
    const previous = gateEvidence({ pr: gatePR({ reviewDecision: "APPROVED" }) });
    const fresh = gateEvidence({ pr: gatePR({ reviewDecision: "APPROVED" }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("fires when a tracked PR state changes", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({ pr: gatePR({ state: "MERGED", merged: true }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /PR state for issue #42 changed/);
  });

  it("fires when a tracked PR leaves tracking", () => {
    const previous = gateEvidence({ pr: gatePR() });
    const fresh = gateEvidence({ pr: null });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /left tracking/);
  });

  it("fires when the tracked PR is replaced by a different PR", () => {
    const previous = gateEvidence({ pr: gatePR({ number: 7 }) });
    const fresh = gateEvidence({ pr: gatePR({ number: 8 }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(
      decision.reasons.join("; "),
      /PR for issue #42 replaced: #7 -> #8/
    );
  });

  it("does not fire when a PR first appears (agent-created draft)", () => {
    const previous = gateEvidence({ pr: null });
    const fresh = gateEvidence({ pr: gatePR() });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("fires when manager signals are present", () => {
    const previous: EvidenceFile = {
      ...gateEvidence(),
      signals: { "42": "worker failed; retry owed" },
    };
    const decision = evaluateGate(previous, gateEvidence(), GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(decision.reasons.join("; "), /signal/);
  });

  it("does not fire on an empty signals object", () => {
    const previous: EvidenceFile = { ...gateEvidence(), signals: {} };
    const decision = evaluateGate(previous, gateEvidence(), GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("does not fire on agent-produced branch and PR sha changes", () => {
    const previous = gateEvidence({
      branch: { localSha: "aaa", remoteSha: "aaa" },
      pr: gatePR({ headSha: "aaa" }),
    });
    const fresh = gateEvidence({
      branch: { localSha: "bbb", remoteSha: "bbb" },
      pr: gatePR({ headSha: "bbb" }),
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("fires when the CI check status changes", () => {
    const previous = gateEvidence({ pr: gatePR({ checkStatus: "PENDING" }) });
    const fresh = gateEvidence({ pr: gatePR({ checkStatus: "FAILURE" }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.match(
      decision.reasons.join("; "),
      /CI check status for issue #42 changed from PENDING to FAILURE/
    );
  });

  it("does not fire when the CI check status is unchanged", () => {
    const previous = gateEvidence({ pr: gatePR({ checkStatus: "SUCCESS" }) });
    const fresh = gateEvidence({ pr: gatePR({ checkStatus: "SUCCESS" }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("does not fire when an approval is dismissed by the agent's own push", () => {
    const previous = gateEvidence({
      pr: gatePR({ reviewDecision: "APPROVED", headSha: "aaa", isDraft: true }),
    });
    const fresh = gateEvidence({
      pr: gatePR({
        reviewDecision: "REVIEW_REQUIRED",
        headSha: "bbb",
        isDraft: true,
      }),
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(
      decision.fire,
      false,
      "head sha advancement plus APPROVED -> REVIEW_REQUIRED is agent-produced"
    );
  });

  it("fires when an approval is dismissed without a head sha change", () => {
    const previous = gateEvidence({
      pr: gatePR({ reviewDecision: "APPROVED", headSha: "aaa" }),
    });
    const fresh = gateEvidence({
      pr: gatePR({ reviewDecision: "REVIEW_REQUIRED", headSha: "aaa" }),
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
  });

  it("does not fire on a draft-to-ready transition alone", () => {
    const previous = gateEvidence({ pr: gatePR({ isDraft: true }) });
    const fresh = gateEvidence({ pr: gatePR({ isDraft: false }) });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(
      decision.fire,
      false,
      "the manager marking its own PR ready is agent-produced output"
    );
  });

  it("does not fire on label changes within scope", () => {
    const previous = gateEvidence({ labels: ["agent"] });
    const fresh = gateEvidence({ labels: ["agent", "bug"] });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, false);
  });

  it("collects multiple reasons in one decision", () => {
    const previous = gateEvidence({
      comments: [],
      pr: gatePR(),
    });
    const fresh = gateEvidence({
      comments: [issueComment(1002, "alice")],
      pr: gatePR({ reviewDecision: "APPROVED" }),
    });
    const decision = evaluateGate(previous, fresh, GATE_IDENTITY);
    assert.strictEqual(decision.fire, true);
    assert.ok(decision.reasons.length >= 2);
  });
});
