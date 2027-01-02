import { describe, it } from "node:test";
import assert from "node:assert";
import { createHmac } from "node:crypto";
import {
  computeSignatureHex,
  deriveMessageId,
  evaluateDelivery,
  extractActor,
  extractIssueNumber,
  isRelevantEvent,
  parseSmeeMessage,
  verifySignature,
  WebhookListener,
  RELEVANT_EVENTS,
  type DeliveryGateOptions,
  type SmeeLike,
  type WebhookDelivery,
} from "../webhook.js";

const SECRET = "test-secret";
const OWNER = "rmyers";
const REPO = "openspec-agent";

const GATES: DeliveryGateOptions = {
  webhookSecret: SECRET,
  owner: OWNER,
  repo: REPO,
  maintainers: ["alice"],
};

function sign(body: string): string {
  return `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("hex")}`;
}

function issuePayload(
  number = 42,
  actor = "alice",
  fullName = `${OWNER}/${REPO}`
): Record<string, unknown> {
  return {
    action: "opened",
    issue: { number },
    sender: { login: actor },
    repository: { full_name: fullName },
  };
}

interface MessageOptions {
  event?: string;
  signature?: string | null;
  payload?: Record<string, unknown>;
  deliveryId?: string;
}

function makeMessage(options: MessageOptions = {}): string {
  const payload = options.payload ?? issuePayload();
  const body = JSON.stringify(payload);
  const message: Record<string, unknown> = {
    "x-github-event": options.event ?? "issues",
    body: payload,
  };
  if (options.deliveryId !== undefined) {
    message["x-github-delivery"] = options.deliveryId;
  }
  const signature =
    options.signature === null ? undefined : options.signature ?? sign(body);
  if (signature !== undefined) {
    message["x-hub-signature-256"] = signature;
  }
  return JSON.stringify(message);
}

const silentLogger = { info: () => {}, error: () => {} };

describe("webhook signature validation", () => {
  it("computes the sha256 hex HMAC of the raw body", () => {
    const body = JSON.stringify(issuePayload());
    assert.strictEqual(
      computeSignatureHex(SECRET, body),
      sign(body).slice("sha256=".length)
    );
  });

  it("accepts a correct X-Hub-Signature-256 header", () => {
    const body = JSON.stringify(issuePayload());
    assert.ok(verifySignature(body, sign(body), SECRET));
  });

  it("rejects a missing signature header", () => {
    const body = JSON.stringify(issuePayload());
    assert.strictEqual(verifySignature(body, undefined, SECRET), false);
  });

  it("rejects a signature computed with a different secret", () => {
    const body = JSON.stringify(issuePayload());
    const wrong = `sha256=${createHmac("sha256", "other").update(body, "utf8").digest("hex")}`;
    assert.strictEqual(verifySignature(body, wrong, SECRET), false);
  });

  it("rejects a signature for a tampered body", () => {
    const body = JSON.stringify(issuePayload());
    assert.strictEqual(verifySignature(`${body} `, sign(body), SECRET), false);
  });

  it("rejects a malformed or wrong-length header", () => {
    const body = JSON.stringify(issuePayload());
    assert.strictEqual(verifySignature(body, "sha256=abc", SECRET), false);
    assert.strictEqual(verifySignature(body, "not-a-signature", SECRET), false);
  });
});

describe("smee message parsing", () => {
  it("splits headers and body from a smee message", () => {
    const payload = issuePayload();
    const parsed = parseSmeeMessage(makeMessage({ payload }));
    assert.ok(parsed !== null);
    assert.strictEqual(parsed.headers["x-github-event"], "issues");
    assert.deepStrictEqual(parsed.payload, payload);
  });

  it("uses the string body verbatim for non-JSON deliveries", () => {
    const parsed = parseSmeeMessage(
      JSON.stringify({ "x-github-event": "issues", body: "raw text" })
    );
    assert.ok(parsed !== null);
    assert.strictEqual(parsed.rawBody, "raw text");
  });

  it("returns null for unparsable or non-object messages", () => {
    assert.strictEqual(parseSmeeMessage("{not json"), null);
    assert.strictEqual(parseSmeeMessage("[1,2,3]"), null);
    assert.strictEqual(parseSmeeMessage('"just a string"'), null);
  });
});

describe("event scope filtering", () => {
  it("accepts issue and comment activity on the configured repository", () => {
    assert.ok(isRelevantEvent("issues", issuePayload(), OWNER, REPO));
    assert.ok(isRelevantEvent("issue_comment", issuePayload(), OWNER, REPO));
    assert.deepStrictEqual([...RELEVANT_EVENTS], ["issues", "issue_comment"]);
  });

  it("ignores other event types", () => {
    assert.strictEqual(isRelevantEvent("push", issuePayload(), OWNER, REPO), false);
    assert.strictEqual(
      isRelevantEvent("pull_request", issuePayload(), OWNER, REPO),
      false
    );
  });

  it("ignores deliveries for other repositories", () => {
    assert.strictEqual(
      isRelevantEvent("issues", issuePayload(42, "alice", "other/repo"), OWNER, REPO),
      false
    );
  });

  it("ignores payloads without a repository field", () => {
    assert.strictEqual(isRelevantEvent("issues", { issue: { number: 1 } }, OWNER, REPO), false);
  });
});

describe("actor and issue extraction", () => {
  it("extracts the sender login as the actor", () => {
    assert.strictEqual(extractActor(issuePayload()), "alice");
    assert.strictEqual(extractActor({}), null);
    assert.strictEqual(extractActor(null), null);
  });

  it("extracts the issue number", () => {
    assert.strictEqual(extractIssueNumber(issuePayload(7)), 7);
    assert.strictEqual(extractIssueNumber({ issue: {} }), null);
    assert.strictEqual(extractIssueNumber(undefined), null);
  });
});

describe("evaluateDelivery gates", () => {
  it("accepts a signature-valid delivery from a maintainer", () => {
    const decision = evaluateDelivery(makeMessage(), GATES);
    assert.strictEqual(decision.status, "accepted");
    assert.ok(decision.delivery !== undefined);
    assert.strictEqual(decision.delivery.event, "issues");
    assert.strictEqual(decision.delivery.actor, "alice");
    assert.strictEqual(decision.delivery.issueNumber, 42);
  });

  it("derives the messageId from the X-GitHub-Delivery header", () => {
    const decision = evaluateDelivery(
      makeMessage({ deliveryId: "delivery-guid-123" }),
      GATES
    );
    assert.strictEqual(decision.status, "accepted");
    assert.ok(decision.delivery !== undefined);
    assert.strictEqual(decision.delivery.messageId, "delivery-guid-123");
  });

  it("falls back to a stable content hash when no delivery id is present", () => {
    const message = makeMessage();
    const first = evaluateDelivery(message, GATES);
    const second = evaluateDelivery(message, GATES);
    assert.strictEqual(first.status, "accepted");
    assert.strictEqual(second.status, "accepted");
    assert.ok(first.delivery !== undefined && second.delivery !== undefined);
    // Identical redeliveries derive the same id, so the durable queue can
    // dedupe them; different bodies derive different ids.
    assert.strictEqual(first.delivery.messageId, second.delivery.messageId);
    assert.match(first.delivery.messageId, /^[0-9a-f]{32}$/);

    const other = evaluateDelivery(makeMessage({ payload: issuePayload(43) }), GATES);
    assert.ok(other.delivery !== undefined);
    assert.notStrictEqual(other.delivery.messageId, first.delivery.messageId);
  });

  it("deriveMessageId prefers the delivery header over the content hash", () => {
    const id = deriveMessageId(
      { "x-github-delivery": "guid-1" },
      "some-body"
    );
    assert.strictEqual(id, "guid-1");
    assert.strictEqual(
      deriveMessageId({}, "some-body"),
      deriveMessageId({}, "some-body")
    );
  });

  it("rejects a delivery with an invalid signature", () => {
    const decision = evaluateDelivery(makeMessage({ signature: "sha256=deadbeef" }), GATES);
    assert.strictEqual(decision.status, "rejected-signature");
    assert.strictEqual(decision.delivery, undefined);
  });

  it("rejects a delivery with no signature header", () => {
    const decision = evaluateDelivery(makeMessage({ signature: null }), GATES);
    assert.strictEqual(decision.status, "rejected-signature");
  });

  it("ignores a delivery from a non-maintainer actor", () => {
    const decision = evaluateDelivery(
      makeMessage({ payload: issuePayload(42, "charlie") }),
      GATES
    );
    assert.strictEqual(decision.status, "ignored-actor");
    assert.strictEqual(decision.delivery, undefined);
  });

  it("ignores events outside the configured scope", () => {
    const pushDecision = evaluateDelivery(
      makeMessage({ event: "push", payload: issuePayload(42, "alice", `${OWNER}/${REPO}`) }),
      GATES
    );
    assert.strictEqual(pushDecision.status, "ignored-event");

    const otherRepoDecision = evaluateDelivery(
      makeMessage({ payload: issuePayload(42, "alice", "other/repo") }),
      GATES
    );
    assert.strictEqual(otherRepoDecision.status, "ignored-event");
  });

  it("reports unparsable messages as invalid", () => {
    const decision = evaluateDelivery("{not json", GATES);
    assert.strictEqual(decision.status, "invalid-message");
  });
});

class FakeSmee implements SmeeLike {
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  started = false;
  stopped = false;
  failStart = false;

  async start(): Promise<unknown> {
    if (this.failStart) {
      throw new Error("connect refused");
    }
    this.started = true;
    return {};
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  emit(data: string): void {
    this.onmessage?.({ data });
  }
}

function listenerOptions(
  smee: FakeSmee,
  onDelivery: (delivery: WebhookDelivery) => void
) {
  return {
    smeeUrl: "https://smee.io/test",
    webhookSecret: SECRET,
    owner: OWNER,
    repo: REPO,
    maintainers: ["alice"],
    onDelivery,
    logger: silentLogger,
    smeeClientFactory: () => smee,
  };
}

describe("WebhookListener", () => {
  it("hands accepted deliveries to the callback and drops rejected ones", async () => {
    const smee = new FakeSmee();
    const accepted: WebhookDelivery[] = [];
    const listener = new WebhookListener(listenerOptions(smee, (d) => accepted.push(d)));
    await listener.start();
    assert.ok(smee.started);

    smee.emit(makeMessage());
    smee.emit(makeMessage({ signature: "sha256=deadbeef" }));
    smee.emit(makeMessage({ payload: issuePayload(42, "charlie") }));
    smee.emit(makeMessage({ event: "push" }));

    assert.strictEqual(accepted.length, 1);
    assert.strictEqual(accepted[0].issueNumber, 42);
    await listener.stop();
    assert.ok(smee.stopped);
  });

  it("logs connection failures without crashing and keeps polling posture", async () => {
    const smee = new FakeSmee();
    smee.failStart = true;
    const errors: unknown[] = [];
    const listener = new WebhookListener({
      ...listenerOptions(smee, () => {}),
      onConnectionError: (err) => errors.push(err),
    });
    // start() must resolve even when the first connection attempt fails.
    await listener.start();
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0] instanceof Error);
    await listener.stop();
  });

  it("stop() is safe when the listener never started", async () => {
    const listener = new WebhookListener(
      listenerOptions(new FakeSmee(), () => {})
    );
    await listener.stop();
  });
});
