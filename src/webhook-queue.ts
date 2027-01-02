import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WebhookDelivery } from "./webhook.js";

/**
 * Per-issue event queues and the cancellation guard for webhook-driven work.
 *
 * Queues are keyed by issue number and strictly independent: one issue's
 * queue never blocks, delays, or cancels another issue's events, and the
 * agent never runs concurrent manager cycles for the same issue.
 *
 * Cancellation of an in-flight action for an issue is only approved when the
 * in-flight session's identifiers — issue number, branch, and recorded head
 * sha — all match current state. If any identifier diverges (the branch moved
 * on, the sha changed, or the session belongs to a different issue), the
 * in-flight action is not canceled and the update queues for normal
 * processing: a stale sha means the in-flight action may have already pushed
 * state the new cycle must account for, not discard.
 */

/** A branch snapshot used by the cancellation guard. */
export interface BranchStateSnapshot {
  /** Whether the issue branch still exists. */
  branchExists: boolean;
  /** The branch's current head sha, or null when it cannot be read. */
  headSha: string | null;
}

/** The identifiers recorded for an in-flight action on one issue. */
export interface InFlightRecord {
  issueNumber: number;
  /** The issue branch the in-flight action works on (`issue-<number>`). */
  branch: string;
  /** The branch head sha recorded when the action started. */
  headSha: string;
}

/**
 * canCancelInFlight reports whether an in-flight action for an issue may be
 * canceled by a newer update for the same issue: the session's issue number,
 * branch existence, and recorded head sha must all match current state.
 */
export function canCancelInFlight(
  record: InFlightRecord,
  updateIssueNumber: number,
  current: BranchStateSnapshot
): boolean {
  if (record.issueNumber !== updateIssueNumber) {
    return false;
  }
  if (!current.branchExists) {
    return false;
  }
  if (current.headSha === null) {
    return false;
  }
  return record.headSha === current.headSha;
}

/**
 * IssueEventQueue keeps one FIFO queue per issue number. Deliveries for
 * different issues are handled independently; processing an issue's queue is
 * serial (never concurrent cycles for the same issue).
 */
export class IssueEventQueue {
  private queues = new Map<number, WebhookDelivery[]>();
  private active = new Set<number>();

  /** Enqueue a delivery for its issue. Never blocks other issues. */
  enqueue(delivery: WebhookDelivery): void {
    const queue = this.queues.get(delivery.issueNumber);
    if (queue === undefined) {
      this.queues.set(delivery.issueNumber, [delivery]);
      return;
    }
    queue.push(delivery);
  }

  /** Number of deliveries waiting for an issue. */
  pendingCount(issueNumber: number): number {
    return this.queues.get(issueNumber)?.length ?? 0;
  }

  /** Whether an issue currently has queued deliveries. */
  hasPending(issueNumber: number): boolean {
    return this.pendingCount(issueNumber) > 0;
  }

  /** Whether an issue's queue is currently being processed. */
  isActive(issueNumber: number): boolean {
    return this.active.has(issueNumber);
  }

  /**
   * processNext drains an issue's queue serially: one handler invocation per
   * delivery, in order. If the issue is already being processed, this returns
   * immediately — the queued deliveries are handled by the running or the
   * next cycle for that issue, never by a concurrent one. Other issues are
   * unaffected.
   */
  async processNext(
    issueNumber: number,
    handler: (delivery: WebhookDelivery) => Promise<void>
  ): Promise<void> {
    if (this.active.has(issueNumber)) {
      return;
    }
    this.active.add(issueNumber);
    try {
      for (;;) {
        const queue = this.queues.get(issueNumber);
        if (queue === undefined || queue.length === 0) {
          return;
        }
        const delivery = queue.shift() as WebhookDelivery;
        await handler(delivery);
      }
    } finally {
      this.active.delete(issueNumber);
    }
  }
}

/**
 * InFlightRegistry tracks the in-flight action per issue and approves
 * cooperative cancellation requests from newer updates. Cancellation is
 * cooperative: requestCancellation only approves when the guard matches, and
 * the in-flight cycle observes the request at its next safe point.
 */
export class InFlightRegistry {
  private records = new Map<number, InFlightRecord>();
  private canceled = new Set<number>();

  /** Record the identifiers of an in-flight action for an issue. */
  begin(issueNumber: number, branch: string, headSha: string): void {
    this.records.set(issueNumber, { issueNumber, branch, headSha });
  }

  /** Clear the in-flight action for an issue (finished or canceled). */
  end(issueNumber: number): void {
    this.records.delete(issueNumber);
    this.canceled.delete(issueNumber);
  }

  /** The recorded in-flight action for an issue, if any. */
  get(issueNumber: number): InFlightRecord | undefined {
    return this.records.get(issueNumber);
  }

  /**
   * requestCancellation evaluates a newer update for an issue against the
   * in-flight action's identifiers. Returns true only when cancellation is
   * approved (issue number, branch, and head sha all match current state);
   * on approval the in-flight cycle is marked for cooperative cancellation at
   * its next safe point. A rejected request leaves the in-flight action
   * untouched and the update queues for normal processing.
   */
  requestCancellation(
    updateIssueNumber: number,
    current: BranchStateSnapshot
  ): boolean {
    const record = this.records.get(updateIssueNumber);
    if (record === undefined) {
      return false;
    }
    if (!canCancelInFlight(record, updateIssueNumber, current)) {
      return false;
    }
    this.canceled.add(updateIssueNumber);
    return true;
  }

  /** Whether the in-flight cycle for an issue should stop at its next safe point. */
  isCancellationRequested(issueNumber: number): boolean {
    return this.canceled.has(issueNumber);
  }
}

/** A delivery persisted in the pending folder, with ordering and idempotency metadata. */
export interface QueuedWebhookItem {
  /** Stable delivery id (GitHub delivery GUID or content hash); the dedupe key. */
  messageId: string;
  /** Epoch milliseconds the item was persisted; pending items sort by this. */
  timestamp: number;
  /** The accepted delivery to process. */
  delivery: WebhookDelivery;
}

/** How many processed message ids are remembered for idempotency checks. */
const PROCESSED_ID_CAP = 1000;

/** Sanitize a message id for use as a file name. */
function sanitizeFileName(messageId: string): string {
  return messageId.replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * FileWebhookQueue is the durable, file-based webhook queue.
 *
 * Accepted deliveries are persisted — before they are processed — as one JSON
 * file per message in the pending folder (`<pendingDir>/<timestamp>-<messageId>.json`),
 * so nothing is lost if the agent is interrupted: on startup the main loop
 * lists the pending folder and handles every pending task. Each item carries
 * a timestamp (for sorting) and a message id (for idempotency): a delivery
 * whose id is already pending or already processed is skipped, and items are
 * marked processed once their cycle completes.
 */
export class FileWebhookQueue {
  private readonly pendingDir: string;
  private readonly processedFile: string;

  constructor(pendingDir: string, processedFile: string) {
    this.pendingDir = pendingDir;
    this.processedFile = processedFile;
  }

  /**
   * enqueue persists an item to the pending folder. Returns false (and writes
   * nothing) when the message id is already pending or already processed —
   * redeliveries are idempotent no-ops.
   */
  async enqueue(item: QueuedWebhookItem): Promise<boolean> {
    await mkdir(this.pendingDir, { recursive: true });
    const pendingIds = await this.pendingIds();
    if (
      pendingIds.has(item.messageId) ||
      (await this.isProcessed(item.messageId))
    ) {
      return false;
    }
    const name = `${item.timestamp}-${sanitizeFileName(item.messageId)}.json`;
    await writeFile(
      join(this.pendingDir, name),
      JSON.stringify(item, null, 2) + "\n",
      "utf8"
    );
    return true;
  }

  /**
   * listPending returns the pending items sorted by timestamp (oldest first,
   * message id breaking ties). Unparsable files are skipped so one corrupt
   * file can never wedge recovery.
   */
  async listPending(): Promise<QueuedWebhookItem[]> {
    let names: string[];
    try {
      names = await readdir(this.pendingDir);
    } catch {
      return [];
    }
    const items: QueuedWebhookItem[] = [];
    for (const name of names.sort()) {
      if (!name.endsWith(".json")) {
        continue;
      }
      try {
        const raw = await readFile(join(this.pendingDir, name), "utf8");
        const parsed: unknown = JSON.parse(raw);
        if (isQueuedWebhookItem(parsed)) {
          items.push(parsed);
        }
      } catch {
        // Corrupt pending file: skip it rather than wedge startup recovery.
      }
    }
    items.sort(
      (a, b) =>
        a.timestamp - b.timestamp ||
        (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0)
    );
    return items;
  }

  /** Number of items currently in the pending folder. */
  async pendingCount(): Promise<number> {
    return (await this.listPending()).length;
  }

  /**
   * markProcessed removes the item from the pending folder and records its
   * message id as processed, so the same id is skipped on later deliveries.
   */
  async markProcessed(messageId: string): Promise<void> {
    let names: string[] = [];
    try {
      names = await readdir(this.pendingDir);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!name.endsWith(`-${sanitizeFileName(messageId)}.json`)) {
        continue;
      }
      try {
        await unlink(join(this.pendingDir, name));
      } catch {
        // Already gone; nothing to do.
      }
    }
    const processed = await this.readProcessed();
    if (!processed.includes(messageId)) {
      processed.push(messageId);
      const capped = processed.slice(-PROCESSED_ID_CAP);
      await writeFile(this.processedFile, JSON.stringify(capped, null, 2) + "\n", "utf8");
    }
  }

  /** isProcessed reports whether a message id was already processed. */
  async isProcessed(messageId: string): Promise<boolean> {
    return (await this.readProcessed()).includes(messageId);
  }

  /** The set of message ids currently sitting in the pending folder. */
  private async pendingIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const item of await this.listPending()) {
      ids.add(item.messageId);
    }
    return ids;
  }

  private async readProcessed(): Promise<string[]> {
    try {
      const raw = await readFile(this.processedFile, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === "string");
      }
    } catch {
      // Missing or corrupt processed file: treat as empty.
    }
    return [];
  }
}

/** Type guard for pending items read back from disk. */
function isQueuedWebhookItem(value: unknown): value is QueuedWebhookItem {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.messageId === "string" &&
    typeof record.timestamp === "number" &&
    typeof record.delivery === "object" &&
    record.delivery !== null
  );
}
