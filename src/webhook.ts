import { createHmac, createHash, timingSafeEqual } from "node:crypto";

/**
 * Webhook intake: an smee-client listener that receives GitHub webhook
 * deliveries over an outbound tunnel and gates them before any agent action.
 *
 * Every delivery passes three deterministic gates, in order:
 * 1. Signature — `X-Hub-Signature-256` must be a valid HMAC-SHA256 of the raw
 *    body computed with the configured webhook secret (timing-safe compare).
 * 2. Scope — only issue/comment activity events on the configured repository.
 * 3. Actor — the delivery actor must be in the maintainer list, the same
 *    authorization rule the polling path enforces.
 *
 * Deliveries failing any gate are logged and dropped; they never trigger a
 * manager cycle or any other agent action.
 */

/** GitHub event types the agent cares about: issue and comment activity. */
export const RELEVANT_EVENTS: readonly string[] = ["issues", "issue_comment"];

export interface WebhookDelivery {
  /**
   * Stable idempotency key for the delivery: the GitHub delivery GUID
   * (`X-GitHub-Delivery`) when present, otherwise a content hash of the raw
   * body. The durable queue uses it to skip redeliveries.
   */
  messageId: string;
  /** GitHub event name (X-GitHub-Event), e.g. "issues" or "issue_comment". */
  event: string;
  /** Login of the account that triggered the delivery. */
  actor: string;
  /** Issue number the delivery concerns. */
  issueNumber: number;
  /** Parsed delivery payload. */
  payload: unknown;
}

export type DeliveryStatus =
  | "accepted"
  | "invalid-message"
  | "rejected-signature"
  | "ignored-event"
  | "ignored-actor";

export interface DeliveryDecision {
  status: DeliveryStatus;
  reason: string;
  /** Populated only when the delivery passed every gate. */
  delivery?: WebhookDelivery;
}

export interface DeliveryGateOptions {
  webhookSecret: string;
  owner: string;
  repo: string;
  maintainers: string[];
}

/** computeSignatureHex returns the sha256 hex HMAC of rawBody for a secret. */
export function computeSignatureHex(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

/**
 * verifySignature checks an X-Hub-Signature-256 header value against the raw
 * body using a timing-safe comparison. Missing, malformed, or mismatched
 * signatures are rejected.
 */
export function verifySignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (typeof signatureHeader !== "string") {
    return false;
  }
  const expected = `sha256=${computeSignatureHex(secret, rawBody)}`;
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(signatureHeader, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * parseSmeeMessage parses the JSON payload of a smee SSE message. smee wraps
 * the original request as its headers plus a `body` field; the body may be a
 * string (non-JSON deliveries) or an object (JSON deliveries). Returns null
 * when the message is not a usable JSON object.
 */
export function parseSmeeMessage(
  data: string
): { headers: Record<string, string>; rawBody: string; payload: unknown } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "body") {
      continue;
    }
    headers[key.toLowerCase()] =
      typeof value === "string" ? value : JSON.stringify(value);
  }
  const body = record.body;
  const rawBody = typeof body === "string" ? body : JSON.stringify(body ?? null);
  return { headers, rawBody, payload: body };
}

/**
 * isRelevantEvent reports whether a delivery is in scope: one of the
 * configured event types on the configured repository. Deliveries for other
 * event types or other repositories are ignored.
 */
export function isRelevantEvent(
  event: string,
  payload: unknown,
  owner: string,
  repo: string
): boolean {
  if (!RELEVANT_EVENTS.includes(event)) {
    return false;
  }
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const fullName = (payload as { repository?: { full_name?: unknown } }).repository
    ?.full_name;
  return fullName === `${owner}/${repo}`;
}

/** extractActor returns the delivery actor's login, or null when absent. */
export function extractActor(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const login = (payload as { sender?: { login?: unknown } }).sender?.login;
  return typeof login === "string" && login !== "" ? login : null;
}

/** extractIssueNumber returns the issue number the delivery concerns. */
export function extractIssueNumber(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const number = (payload as { issue?: { number?: unknown } }).issue?.number;
  return typeof number === "number" && Number.isInteger(number) ? number : null;
}

/**
 * evaluateDelivery runs a raw smee message through the signature, scope, and
 * actor gates and returns the decision. Accepted deliveries carry the parsed
 * delivery; every other outcome carries the reason for the log.
 */
/**
 * deriveMessageId produces the stable idempotency key for a delivery: the
 * GitHub delivery GUID (`X-GitHub-Delivery`) when present, otherwise a sha256
 * hash of the raw body — identical redeliveries hash identically, so the
 * durable queue can dedupe them.
 */
export function deriveMessageId(
  headers: Record<string, string>,
  rawBody: string
): string {
  const delivery = headers["x-github-delivery"];
  if (typeof delivery === "string" && delivery.length > 0) {
    return delivery;
  }
  return createHash("sha256").update(rawBody, "utf8").digest("hex").slice(0, 32);
}

export function evaluateDelivery(
  message: string,
  options: DeliveryGateOptions
): DeliveryDecision {
  const parsed = parseSmeeMessage(message);
  if (parsed === null) {
    return { status: "invalid-message", reason: "delivery is not a JSON object" };
  }
  const { headers, rawBody, payload } = parsed;

  const signature = headers["x-hub-signature-256"];
  if (!verifySignature(rawBody, signature, options.webhookSecret)) {
    return {
      status: "rejected-signature",
      reason: "missing or invalid X-Hub-Signature-256 signature",
    };
  }

  const event = headers["x-github-event"] ?? "";
  if (!isRelevantEvent(event, payload, options.owner, options.repo)) {
    return {
      status: "ignored-event",
      reason: `event "${event}" is outside the configured scope`,
    };
  }

  const actor = extractActor(payload);
  if (actor === null || !options.maintainers.includes(actor)) {
    return {
      status: "ignored-actor",
      reason: `actor "${actor ?? "unknown"}" is not in the maintainer list`,
    };
  }

  const issueNumber = extractIssueNumber(payload);
  if (issueNumber === null) {
    return {
      status: "ignored-event",
      reason: "delivery carries no issue number",
    };
  }

  return {
    status: "accepted",
    reason: "signature, scope, and actor gates passed",
    delivery: {
      messageId: deriveMessageId(headers, rawBody),
      event,
      actor,
      issueNumber,
      payload,
    },
  };
}

/** Minimal shape of the smee-client object this module uses; injectable for tests. */
export interface SmeeLike {
  // The real client types these as MessageEvent/ErrorEvent; `any` keeps the
  // seam structural so both the real client and test fakes satisfy it.
  onmessage: ((msg: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  start(): Promise<unknown>;
  stop(): Promise<void>;
}

export interface SmeeClientFactoryOptions {
  source: string;
}

export type SmeeClientFactory = (
  options: SmeeClientFactoryOptions
) => SmeeLike;

export interface WebhookListenerOptions {
  smeeUrl: string;
  webhookSecret: string;
  owner: string;
  repo: string;
  maintainers: string[];
  /** Called for every delivery that passed all three gates. */
  onDelivery: (delivery: WebhookDelivery) => void;
  /** Called when the connection to the smee endpoint fails; the agent keeps polling. */
  onConnectionError?: (err: unknown) => void;
  logger?: { info(message: string): void; error(message: string): void };
  /** Test seam: builds the underlying smee client. Defaults to smee-client. */
  smeeClientFactory?: SmeeClientFactory;
}

const defaultLogger = {
  info: (message: string) => console.log(message),
  error: (message: string) => console.error(message),
};

// The smee client requires a target URL even when forwarding is disabled
// (this module consumes deliveries through onmessage, never via forwarding).
const UNUSED_TARGET = "http://127.0.0.1:9/unforwarded";

/**
 * WebhookListener wraps an smee-client connection: it connects outbound to
 * the configured smee URL, gates every delivery, and hands accepted
 * deliveries to the caller. Connection failures are logged and never crash
 * the agent — the polling loop keeps running and smee reconnects on its own.
 */
export class WebhookListener {
  private readonly options: WebhookListenerOptions;
  private readonly logger: { info(message: string): void; error(message: string): void };
  private smee: SmeeLike | null = null;
  private stopped = false;

  constructor(options: WebhookListenerOptions) {
    this.options = options;
    this.logger = options.logger ?? defaultLogger;
  }

  /**
   * start connects to the smee endpoint. A failed first connection is logged
   * and swallowed: the listener stays usable and the agent degrades to
   * polling while smee retries.
   */
  async start(): Promise<void> {
    this.stopped = false;
    this.smee = await this.createSmeeClient();
    this.smee.onmessage = (msg) =>
      this.handleMessage(typeof msg.data === "string" ? msg.data : String(msg.data ?? ""));
    this.smee.onerror = (err) => {
      this.logger.error(`Webhook connection error: ${describeError(err)}`);
      this.options.onConnectionError?.(err);
    };
    try {
      await this.smee.start();
      this.logger.info(`Webhook listener connected to ${this.options.smeeUrl}`);
    } catch (err) {
      // The agent keeps running on the polling loop; smee keeps retrying.
      this.logger.error(
        `Webhook listener failed to connect: ${describeError(err)}; continuing with polling`
      );
      this.options.onConnectionError?.(err);
    }
  }

  /** stop closes the smee connection; safe to call when never started. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.smee !== null) {
      await this.smee.stop();
      this.smee = null;
    }
  }

  private handleMessage(data: string): void {
    if (this.stopped) {
      return;
    }
    const decision = evaluateDelivery(data, {
      webhookSecret: this.options.webhookSecret,
      owner: this.options.owner,
      repo: this.options.repo,
      maintainers: this.options.maintainers,
    });
    if (decision.status === "accepted" && decision.delivery !== undefined) {
      this.logger.info(
        `Webhook accepted: ${decision.delivery.event} from ${decision.delivery.actor} for issue #${decision.delivery.issueNumber}`
      );
      this.options.onDelivery(decision.delivery);
      return;
    }
    this.logger.error(`Webhook ${decision.status}: ${decision.reason}`);
  }

  private async createSmeeClient(): Promise<SmeeLike> {
    if (this.options.smeeClientFactory !== undefined) {
      return this.options.smeeClientFactory({ source: this.options.smeeUrl });
    }
    const { default: SmeeClient } = await import("smee-client");
    return new SmeeClient({
      source: this.options.smeeUrl,
      target: UNUSED_TARGET,
      forward: false,
      logger: this.logger,
    });
  }
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
