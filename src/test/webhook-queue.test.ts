import { describe, it } from "node:test";
import assert from "node:assert";
import {
  IssueEventQueue,
  InFlightRegistry,
  canCancelInFlight,
  type BranchStateSnapshot,
} from "../webhook-queue.js";
import type { WebhookDelivery } from "../webhook.js";

function delivery(issueNumber: number, actor = "alice"): WebhookDelivery {
  return {
    event: "issues",
    actor,
    issueNumber,
    payload: { issue: { number: issueNumber } },
  };
}

const MATCHING: BranchStateSnapshot = {
  branchExists: true,
  headSha: "abc123",
};

describe("canCancelInFlight", () => {
  const record = { issueNumber: 42, branch: "issue-42", headSha: "abc123" };

  it("approves when issue number, branch, and head sha all match", () => {
    assert.ok(canCancelInFlight(record, 42, MATCHING));
  });

  it("refuses when the branch head sha has diverged", () => {
    assert.strictEqual(
      canCancelInFlight(record, 42, { branchExists: true, headSha: "def456" }),
      false
    );
  });

  it("refuses when the branch no longer exists", () => {
    assert.strictEqual(
      canCancelInFlight(record, 42, { branchExists: false, headSha: "abc123" }),
      false
    );
  });

  it("refuses when the head sha cannot be read", () => {
    assert.strictEqual(
      canCancelInFlight(record, 42, { branchExists: true, headSha: null }),
      false
    );
  });

  it("refuses cross-issue cancellation", () => {
    assert.strictEqual(canCancelInFlight(record, 41, MATCHING), false);
  });
});

describe("IssueEventQueue", () => {
  it("keeps queues for different issues independent", async () => {
    const queue = new IssueEventQueue();
    queue.enqueue(delivery(41));
    queue.enqueue(delivery(42));
    queue.enqueue(delivery(42));

    const processed: number[] = [];
    await queue.processNext(41, async (d) => {
      processed.push(d.issueNumber);
    });

    assert.deepStrictEqual(processed, [41]);
    assert.strictEqual(queue.pendingCount(42), 2);
    assert.ok(queue.hasPending(42));
    assert.strictEqual(queue.pendingCount(41), 0);
  });

  it("processes an issue's deliveries serially, in order", async () => {
    const queue = new IssueEventQueue();
    queue.enqueue(delivery(41, "a"));
    queue.enqueue(delivery(41, "b"));
    queue.enqueue(delivery(41, "c"));

    const order: string[] = [];
    await queue.processNext(41, async (d) => {
      order.push(d.actor);
    });
    assert.deepStrictEqual(order, ["a", "b", "c"]);
  });

  it("never runs concurrent cycles for the same issue", async () => {
    const queue = new IssueEventQueue();
    queue.enqueue(delivery(41));

    let releaseFirst: (() => void) | null = null;
    let calls = 0;
    const firstStarted = new Promise<void>((resolve) => {
      const first = queue.processNext(41, async () => {
        calls += 1;
        if (calls === 1) {
          resolve();
          await new Promise<void>((r) => {
            releaseFirst = r;
          });
        }
      });
      void first;
    });
    await firstStarted;
    assert.ok(queue.isActive(41));

    // A second delivery arrives while the first cycle is in flight.
    queue.enqueue(delivery(41));
    let secondCycleStarted = false;
    await queue.processNext(41, async () => {
      secondCycleStarted = true;
    });
    // The second call returned without starting a concurrent cycle.
    assert.strictEqual(secondCycleStarted, false);
    assert.strictEqual(queue.pendingCount(41), 1);

    // The running cycle picks up the remaining delivery.
    (releaseFirst as (() => void) | null)?.();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(queue.pendingCount(41), 0);
    assert.strictEqual(queue.isActive(41), false);
  });

  it("one issue's work does not block another issue's queue", async () => {
    const queue = new IssueEventQueue();
    queue.enqueue(delivery(41));
    queue.enqueue(delivery(42));

    let release41: (() => void) | null = null;
    const blocking = queue.processNext(41, async () => {
      await new Promise<void>((r) => {
        release41 = r;
      });
    });

    const processed42: number[] = [];
    await queue.processNext(42, async (d) => {
      processed42.push(d.issueNumber);
    });

    assert.deepStrictEqual(processed42, [42]);
    (release41 as (() => void) | null)?.();
    await blocking;
  });
});

describe("InFlightRegistry", () => {
  it("approves cancellation when all identifiers match", () => {
    const registry = new InFlightRegistry();
    registry.begin(42, "issue-42", "abc123");
    assert.ok(registry.requestCancellation(42, MATCHING));
    assert.ok(registry.isCancellationRequested(42));
  });

  it("refuses cancellation when the head sha diverged", () => {
    const registry = new InFlightRegistry();
    registry.begin(42, "issue-42", "abc123");
    assert.strictEqual(
      registry.requestCancellation(42, { branchExists: true, headSha: "def456" }),
      false
    );
    assert.strictEqual(registry.isCancellationRequested(42), false);
    assert.ok(registry.get(42) !== undefined);
  });

  it("refuses cancellation when the branch is gone", () => {
    const registry = new InFlightRegistry();
    registry.begin(42, "issue-42", "abc123");
    assert.strictEqual(
      registry.requestCancellation(42, { branchExists: false, headSha: null }),
      false
    );
  });

  it("refuses cross-issue cancellation", () => {
    const registry = new InFlightRegistry();
    registry.begin(41, "issue-41", "abc123");
    assert.strictEqual(registry.requestCancellation(42, MATCHING), false);
    assert.strictEqual(registry.isCancellationRequested(42), false);
    assert.ok(registry.get(41) !== undefined);
  });

  it("refuses cancellation when nothing is in flight", () => {
    const registry = new InFlightRegistry();
    assert.strictEqual(registry.requestCancellation(42, MATCHING), false);
  });

  it("end() clears the record and any pending cancellation", () => {
    const registry = new InFlightRegistry();
    registry.begin(42, "issue-42", "abc123");
    registry.requestCancellation(42, MATCHING);
    registry.end(42);
    assert.strictEqual(registry.get(42), undefined);
    assert.strictEqual(registry.isCancellationRequested(42), false);
  });
});