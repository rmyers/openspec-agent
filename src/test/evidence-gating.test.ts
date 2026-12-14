import { describe, it } from "node:test";
import assert from "node:assert";
import { Agent } from "../agent.js";
import {
  evidenceFilePath,
  readEvidenceFile,
  writeEvidenceFile,
  EVIDENCE_VERSION,
  type Evidence,
} from "../evidence.js";
import { TestHarness } from "./harness.js";

function issueFixture(overrides: Record<string, unknown> = {}): unknown {
  return {
    number: 42,
    title: "Add feature X",
    body: "Please add feature X.",
    user: { login: "alice" },
    labels: [{ name: "agent:propose" }],
    ...overrides,
  };
}

function commentFixture(
  author: string,
  body: string,
  createdAt: string,
  id: number
): unknown {
  return { id, user: { login: author }, body, created_at: createdAt };
}

function baselineEvidence(): Evidence {
  return {
    version: EVIDENCE_VERSION,
    issues: {
      "42": {
        labels: ["agent:propose"],
        comments: [
          {
            id: 1001,
            author: "openspec-bot",
            createdAt: "2026-12-01T10:00:00Z",
          },
        ],
        prComments: [],
        branch: { localSha: null, remoteSha: null, lastStatus: null },
        pr: null,
      },
    },
  };
}

describe("Evidence-gated polling", () => {
  it("skips the manager on an idle poll with zero LLM requests", async () => {
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [issueFixture()];
      harness.github.comments[42] = [
        commentFixture(
          "openspec-bot",
          "Proposal posted: add feature X.",
          "2026-12-01T10:00:00Z",
          1001
        ),
      ];
      harness.createIssueBranch(42, "agent-status: proposed");
      writeEvidenceFile(evidenceFilePath(harness.sessionsDir), baselineEvidence());
      harness.managerTurns = [{ text: "must not run" }];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      assert.deepStrictEqual(
        await harness.managerRequests(),
        [],
        "an idle poll must make zero manager LLM requests"
      );
      assert.deepStrictEqual(await harness.workerRequests(), []);
      assert.deepStrictEqual(await harness.postedComments(), []);

      const evidence = readEvidenceFile(evidenceFilePath(harness.sessionsDir));
      assert.ok(evidence, "the observed evidence is still written on skip");
    } finally {
      await harness.close();
    }
  });

  it("fires exactly one cycle on a new maintainer issue comment", async () => {
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [issueFixture()];
      harness.github.comments[42] = [
        commentFixture(
          "openspec-bot",
          "Proposal posted: add feature X.",
          "2026-12-01T10:00:00Z",
          1001
        ),
        commentFixture(
          "alice",
          "Please also cover the error case.",
          "2026-12-02T09:00:00Z",
          1002
        ),
      ];
      harness.createIssueBranch(42, "agent-status: proposed");
      writeEvidenceFile(evidenceFilePath(harness.sessionsDir), baselineEvidence());
      harness.managerTurns = [
        { text: "Issue 42: new maintainer feedback recorded; revision delegated." },
      ];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      const managerRequests = await harness.managerRequests();
      assert.strictEqual(
        managerRequests.length,
        1,
        "a new maintainer comment must fire exactly one manager cycle"
      );
      assert.match(
        managerRequests[0].systemPrompt,
        /"id": 1002/,
        "the snapshot must carry the new maintainer comment"
      );

      const evidence = readEvidenceFile(evidenceFilePath(harness.sessionsDir));
      assert.ok(evidence);
      assert.ok(
        evidence.issues["42"].comments.some((comment) => comment.id === 1002),
        "the rewritten evidence must include the new comment"
      );

      await agent.testPollOnce();
      assert.strictEqual(
        (await harness.managerRequests()).length,
        1,
        "the following idle poll must skip"
      );
    } finally {
      await harness.close();
    }
  });

  it("fires exactly one cycle on a review decision change to APPROVED", async () => {
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [issueFixture()];
      harness.github.comments[42] = [
        commentFixture(
          "openspec-bot",
          "Proposal posted: add feature X.",
          "2026-12-01T10:00:00Z",
          1001
        ),
      ];
      harness.github.pullRequests = [
        {
          number: 7,
          state: "OPEN",
          merged: false,
          reviewDecision: "APPROVED",
          headRefName: "issue-42",
          headRefOid: "abc123",
          comments: [],
        },
      ];
      harness.createIssueBranch(42, "agent-status: pr-ready");
      const evidence = baselineEvidence();
      evidence.issues["42"].pr = {
        number: 7,
        state: "OPEN",
        merged: false,
        reviewDecision: null,
        headRefName: "issue-42",
        headSha: "abc123",
        comments: [],
      };
      writeEvidenceFile(evidenceFilePath(harness.sessionsDir), evidence);
      harness.managerTurns = [
        { text: "Issue 42: PR approved; archive delegated." },
      ];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      const managerRequests = await harness.managerRequests();
      assert.strictEqual(
        managerRequests.length,
        1,
        "a review decision change must fire exactly one manager cycle"
      );

      await agent.testPollOnce();
      assert.strictEqual(
        (await harness.managerRequests()).length,
        1,
        "the following idle poll must skip"
      );
    } finally {
      await harness.close();
    }
  });

  it("does not fire on agent-produced changes (own comment, branch shas)", async () => {
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [issueFixture()];
      harness.github.comments[42] = [
        commentFixture(
          "openspec-bot",
          "Proposal posted: add feature X.",
          "2026-12-01T10:00:00Z",
          1001
        ),
        commentFixture(
          "openspec-bot",
          "Follow-up note from the agent.",
          "2026-12-02T09:00:00Z",
          1002
        ),
      ];
      harness.createIssueBranch(42, "agent-status: proposed");
      writeEvidenceFile(evidenceFilePath(harness.sessionsDir), baselineEvidence());
      harness.managerTurns = [{ text: "must not run" }];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      assert.deepStrictEqual(
        await harness.managerRequests(),
        [],
        "agent-produced comment ids and branch shas must not fire the gate"
      );
    } finally {
      await harness.close();
    }
  });
});
