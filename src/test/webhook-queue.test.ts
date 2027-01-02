import { describe, it } from "node:test";
import assert from "node:assert";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FileWebhookQueue,
  IssueEventQueue,
  InFlightRegistry,
  canCancelInFlight,
  type BranchStateSnapshot,
  type QueuedWebhookItem,
} from "../webhook-queue.js";
import type { WebhookDelivery } from "../webhook.js";

let deliveryCounter = 0;

function delivery(issueNumber: number, actor = "alice"): WebhookDelivery {
  deliveryCounter += 1;
  return {
    messageId: `msg-${issueNumber}-${deliveryCounter}`,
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

describe("FileWebhookQueue", () => {
  async function makeQueue(): Promise<FileWebhookQueue> {
    const dir = await mkdtemp(join(tmpdir(), "webhook-queue-test-"));
    return new FileWebhookQueue(
      join(dir, "webhook-pending"),
      join(dir, "webhook-processed.json")
    );
  }

  function item(messageId: string, timestamp: number, issueNumber = 42): QueuedWebhookItem {
    return { messageId, timestamp, delivery: delivery(issueNumber) };
  }

  it("persists items to the pending folder and survives a restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "webhook-queue-test-"));
    const pendingDir = join(dir, "webhook-pending");
    const processedFile = join(dir, "webhook-processed.json");
    const queue = new FileWebhookQueue(pendingDir, processedFile);

    const queued = await queue.enqueue(item("msg-1", 1000));
    assert.strictEqual(queued, true);

    // A fresh queue instance over the same directory simulates a restart:
    // the pending item is still there, with its contents intact.
    const restarted = new FileWebhookQueue(pendingDir, processedFile);
    const pending = await restarted.listPending();
    assert.strictEqual(pending.length, 1);
    assert.strictEqual(pending[0].messageId, "msg-1");
    assert.strictEqual(pending[0].timestamp, 1000);
    assert.strictEqual(pending[0].delivery.issueNumber, 42);

    const files = await readdir(pendingDir);
    assert.strictEqual(files.length, 1);
    assert.ok(files[0].startsWith("1000-"));
    await rm(dir, { recursive: true, force: true });
  });

  it("lists pending items sorted by timestamp, oldest first", async () => {
    const queue = await makeQueue();
    await queue.enqueue(item("msg-300", 300));
    await queue.enqueue(item("msg-100", 100));
    await queue.enqueue(item("msg-200", 200));

    const pending = await queue.listPending();
    assert.deepStrictEqual(
      pending.map((p) => p.messageId),
      ["msg-100", "msg-200", "msg-300"]
    );
  });

  it("breaks timestamp ties by message id", async () => {
    const queue = await makeQueue();
    await queue.enqueue(item("msg-b", 100));
    await queue.enqueue(item("msg-a", 100));

    const pending = await queue.listPending();
    assert.deepStrictEqual(
      pending.map((p) => p.messageId),
      ["msg-a", "msg-b"]
    );
  });

  it("skips a delivery whose message id is already pending", async () => {
    const queue = await makeQueue();
    const first = await queue.enqueue(item("msg-dup", 100));
    const second = await queue.enqueue(item("msg-dup", 200));
    assert.strictEqual(first, true);
    assert.strictEqual(second, false);
    assert.strictEqual(await queue.pendingCount(), 1);
  });

  it("skips a delivery whose message id was already processed", async () => {
    const queue = await makeQueue();
    await queue.enqueue(item("msg-done", 100));
    await queue.markProcessed("msg-done");

    assert.strictEqual(await queue.isProcessed("msg-done"), true);
    const again = await queue.enqueue(item("msg-done", 200));
    assert.strictEqual(again, false);
    assert.strictEqual(await queue.pendingCount(), 0);
  });

  it("markProcessed removes the pending file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "webhook-queue-test-"));
    const pendingDir = join(dir, "webhook-pending");
    const queue = new FileWebhookQueue(pendingDir, join(dir, "webhook-processed.json"));
    await queue.enqueue(item("msg-1", 100));

    await queue.markProcessed("msg-1");
    assert.strictEqual(await queue.pendingCount(), 0);
    assert.strictEqual((await readdir(pendingDir)).length, 0);
    await rm(dir, { recursive: true, force: true });
  });

  it("recovers every pending task in timestamp order on startup", async () => {
    const dir = await mkdtemp(join(tmpdir(), "webhook-queue-test-"));
    const pendingDir = join(dir, "webhook-pending");
    const processedFile = join(dir, "webhook-processed.json");

    // First run: three deliveries are persisted, then the process is
    // interrupted before any of them is processed.
    const firstRun = new FileWebhookQueue(pendingDir, processedFile);
    await firstRun.enqueue(item("msg-3", 300, 43));
    await firstRun.enqueue(item("msg-1", 100, 41));
    await firstRun.enqueue(item("msg-2", 200, 42));

    // Restart: a fresh queue finds the pending tasks and the main loop
    // handles them oldest first, marking each processed as it completes.
    const restarted = new FileWebhookQueue(pendingDir, processedFile);
    const handled: string[] = [];
    for (const pending of await restarted.listPending()) {
      handled.push(pending.messageId);
      await restarted.markProcessed(pending.messageId);
    }
    assert.deepStrictEqual(handled, ["msg-1", "msg-2", "msg-3"]);
    assert.strictEqual(await restarted.pendingCount(), 0);
    assert.strictEqual(await restarted.isProcessed("msg-1"), true);
    await rm(dir, { recursive: true, force: true });
  });

  it("skips a corrupt pending file instead of wedging recovery", async () => {
    const dir = await mkdtemp(join(tmpdir(), "webhook-queue-test-"));
    const pendingDir = join(dir, "webhook-pending");
    const queue = new FileWebhookQueue(pendingDir, join(dir, "webhook-processed.json"));
    await queue.enqueue(item("msg-1", 100));
    await writeFile(join(pendingDir, "1500-corrupt.json"), "{not json", "utf8");

    const pending = await queue.listPending();
    assert.deepStrictEqual(
      pending.map((p) => p.messageId),
      ["msg-1"]
    );
    await rm(dir, { recursive: true, force: true });
  });
});
