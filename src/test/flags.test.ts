import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FLAGS_FILENAME,
  FLAGS_OFF_RECHECK_INTERVAL_MS,
  defaultFlags,
  effectiveWaitMs,
  flagsPath,
  isFeatureEnabled,
  loadFlags,
  parseFlags,
} from "../flags.js";

const DEFAULT_INTERVAL = 60_000;

describe("flags.json loader", () => {
  let dir: string;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "flags-test-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe("missing file", () => {
    it("falls back to defaults when flags.json is absent", () => {
      const empty = mkdtempSync(join(tmpdir(), "flags-empty-"));
      try {
        const flags = loadFlags(empty, DEFAULT_INTERVAL);
        assert.deepStrictEqual(flags, defaultFlags(DEFAULT_INTERVAL));
        assert.strictEqual(flags.pollIntervalMs, DEFAULT_INTERVAL);
        assert.deepStrictEqual(flags.features, {});
      } finally {
        rmSync(empty, { recursive: true, force: true });
      }
    });

    it("flagsPath points at flags.json inside the sessions directory", () => {
      assert.strictEqual(flagsPath(dir), join(dir, FLAGS_FILENAME));
    });
  });

  describe("malformed file", () => {
    it("falls back to defaults when the JSON is unparsable", () => {
      writeFileSync(flagsPath(dir), "{not json");
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.deepStrictEqual(flags, defaultFlags(DEFAULT_INTERVAL));
    });

    it("falls back to defaults when the content is not an object", () => {
      writeFileSync(flagsPath(dir), "[1, 2, 3]");
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.strictEqual(flags.pollIntervalMs, DEFAULT_INTERVAL);
    });

    it("ignores an invalid pollIntervalMs and keeps the default", () => {
      writeFileSync(
        flagsPath(dir),
        JSON.stringify({ pollIntervalMs: -5 })
      );
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.strictEqual(flags.pollIntervalMs, DEFAULT_INTERVAL);
    });

    it("ignores non-boolean feature values", () => {
      writeFileSync(
        flagsPath(dir),
        JSON.stringify({ features: { dashboard: "yes" } })
      );
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.deepStrictEqual(flags.features, {});
    });
  });

  describe("well-formed file", () => {
    it("applies feature toggles and poll frequency overrides", () => {
      writeFileSync(
        flagsPath(dir),
        JSON.stringify({
          features: { dashboard: false, worker: true },
          pollIntervalMs: 5_000,
        })
      );
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.strictEqual(flags.pollIntervalMs, 5_000);
      assert.strictEqual(isFeatureEnabled(flags, "dashboard"), false);
      assert.strictEqual(isFeatureEnabled(flags, "worker"), true);
    });

    it("unlisted features default to enabled", () => {
      const flags = parseFlags(JSON.stringify({ features: {} }), DEFAULT_INTERVAL);
      assert.strictEqual(isFeatureEnabled(flags, "anything"), true);
    });

    it("a feature listed as false is disabled", () => {
      const flags = parseFlags(
        JSON.stringify({ features: { dashboard: false } }),
        DEFAULT_INTERVAL
      );
      assert.strictEqual(isFeatureEnabled(flags, "dashboard"), false);
    });
  });

  describe("poll frequency and off behavior", () => {
    it("uses the configured interval as the wait between cycles", () => {
      const flags = parseFlags(
        JSON.stringify({ pollIntervalMs: 12_000 }),
        DEFAULT_INTERVAL
      );
      assert.strictEqual(effectiveWaitMs(flags), 12_000);
    });

    it("an interval of 0 turns polling off and maps to a fixed re-check interval", () => {
      const flags = parseFlags(
        JSON.stringify({ pollIntervalMs: 0 }),
        DEFAULT_INTERVAL
      );
      assert.strictEqual(flags.pollIntervalMs, 0);
      assert.strictEqual(effectiveWaitMs(flags), FLAGS_OFF_RECHECK_INTERVAL_MS);
      assert.ok(FLAGS_OFF_RECHECK_INTERVAL_MS > 0);
    });

    it("defaults to the configured interval when no override is present", () => {
      const flags = defaultFlags(DEFAULT_INTERVAL);
      assert.strictEqual(effectiveWaitMs(flags), DEFAULT_INTERVAL);
    });
  });
});