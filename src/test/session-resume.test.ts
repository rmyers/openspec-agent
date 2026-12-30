import { describe, it } from "node:test";
import assert from "node:assert";
import { Agent } from "../agent.js";
import { TestHarness } from "./harness.js";

// issueFixture returns an in-scope open issue with no comments and no PR, so
// the delegation guard has nothing to refuse.
function issueFixture(): unknown {
  return {
    number: 42,
    title: "Add feature X",
    body: "Please add feature X.",
    user: { login: "alice" },
    labels: [{ name: "agent" }],
  };
}

describe("Worker session resume", () => {
  it("a second delegation for the same issue continues the first session's history", async () => {
    // The manager delegates two tasks for issue 42 in one cycle (no phase is
    // set, so no stage compaction intervenes). The second worker session must
    // carry the first task prompt as session history: with the old
    // SessionManager.create behavior it started blank and the fact below
    // would not appear in the second request at all.
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [issueFixture()];
      const secret = "SECRET-FORBANNA=42";
      harness.managerTurns = [
        {
          name: "delegate_to_worker",
          args: { issue_number: 42, task: `Do task one. Remember ${secret}.` },
        },
        {
          name: "delegate_to_worker",
          args: { issue_number: 42, task: "Do task two." },
        },
        { text: "Issue 42: both delegated tasks done." },
      ];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      const workerRequests = await harness.workerRequests();
      assert.strictEqual(
        workerRequests.length,
        2,
        "one worker LLM request per delegation"
      );

      const first = workerRequests[0];
      assert.deepStrictEqual(
        first.messageRoles,
        ["system", "user"],
        "the first delegation starts a fresh session"
      );
      assert.match(
        first.userPrompt,
        new RegExp(secret),
        "the first worker request carries the first task prompt"
      );

      const second = workerRequests[1];
      assert.deepStrictEqual(
        second.messageRoles,
        ["system", "user", "assistant", "user"],
        "the second delegation resumes the first session, so the first " +
          "turn's user prompt and reply precede the new task"
      );
      assert.ok(
        second.userPrompts && second.userPrompts.length === 2,
        "the resumed session re-sends both user messages"
      );
      assert.match(
        second.userPrompts![0],
        new RegExp(secret),
        "a fact stated in the first worker prompt is observed in the " +
          "second session's context"
      );
      assert.match(second.userPrompts![1], /Do task two\./);
    } finally {
      await harness.close();
    }
  });

  it("delegations for different issues never share session history", async () => {
    const harness = new TestHarness();
    await harness.start();
    try {
      harness.github.issues = [
        issueFixture(),
        {
          number: 43,
          title: "Add feature Y",
          body: "Please add feature Y.",
          user: { login: "alice" },
          labels: [{ name: "agent" }],
        },
      ];
      harness.managerTurns = [
        {
          name: "delegate_to_worker",
          args: {
            issue_number: 42,
            task: "Do task one. Remember SECRET-FORBANNA=42.",
          },
        },
        {
          name: "delegate_to_worker",
          args: { issue_number: 43, task: "Do task one for issue 43." },
        },
        { text: "Issues 42 and 43: first tasks done." },
      ];
      await harness.applyState();

      const agent = new Agent(harness.agentConfig());
      await agent.testPollOnce();

      const workerRequests = await harness.workerRequests();
      assert.strictEqual(workerRequests.length, 2);
      assert.deepStrictEqual(
        workerRequests[1].messageRoles,
        ["system", "user"],
        "issue 43's worker starts fresh — issue 42's history stays in " +
          "its own session directory"
      );
    } finally {
      await harness.close();
    }
  });
});
