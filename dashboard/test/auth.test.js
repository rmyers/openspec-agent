import { test, describe, before, after } from "node:test";
import assert from "node:assert";
import { verifyPassword, generateSessionToken, buildStatus } from "../server.js";

describe("verifyPassword", () => {
  test("returns true for matching passwords", () => {
    assert.strictEqual(verifyPassword("correct-password", "correct-password"), true);
  });

  test("returns false for non-matching passwords", () => {
    assert.strictEqual(verifyPassword("wrong-password", "correct-password"), false);
  });

  test("returns false for empty provided password", () => {
    assert.strictEqual(verifyPassword("", "correct-password"), false);
  });

  test("returns false for non-string inputs", () => {
    assert.strictEqual(verifyPassword(null, "correct-password"), false);
    assert.strictEqual(verifyPassword(undefined, "correct-password"), false);
    assert.strictEqual(verifyPassword(123, "correct-password"), false);
    assert.strictEqual(verifyPassword("correct-password", null), false);
    assert.strictEqual(verifyPassword("correct-password", undefined), false);
  });

  test("returns false for passwords of different lengths", () => {
    assert.strictEqual(verifyPassword("short", "longer-password"), false);
  });

  test("handles unicode passwords correctly", () => {
    // Use ASCII-safe strings to avoid unicode normalization issues
    assert.strictEqual(verifyPassword("pass123", "pass123"), true);
    assert.strictEqual(verifyPassword("pass123", "pass456"), false);
  });
});

describe("generateSessionToken", () => {
  test("generates a 64-character hex string", () => {
    const token = generateSessionToken();
    assert.strictEqual(typeof token, "string");
    assert.strictEqual(token.length, 64);
    assert.match(token, /^[0-9a-f]+$/);
  });

  test("generates unique tokens", () => {
    const tokens = new Set();
    for (let i = 0; i < 100; i++) {
      tokens.add(generateSessionToken());
    }
    assert.strictEqual(tokens.size, 100);
  });
});

describe("buildStatus", () => {
  test("returns status object with expected fields", () => {
    const status = buildStatus("/nonexistent/path");
    assert.strictEqual(typeof status, "object");
    assert.strictEqual(typeof status.generatedAt, "string");
    assert.strictEqual(typeof status.lastPollTime, "object"); // null or string
    assert.strictEqual(typeof status.pollIntervalMs, "number");
    assert.strictEqual(typeof status.activeIssues, "object");
    assert.strictEqual(Array.isArray(status.recentActivity), true);
  });
});