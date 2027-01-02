import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONFIG_FILENAME,
  FLAGS_OFF_RECHECK_INTERVAL_MS,
  configPath,
  defaultFlags,
  effectiveWaitMs,
  isFeatureEnabled,
  loadFlags,
  parseFlags,
} from "../flags.js";

const DEFAULT_INTERVAL = 60_000;

describe("openspec-agent.json loader", () => {
  let dir: string;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "flags-test-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe("missing file", () => {
    it("falls back to defaults when openspec-agent.json is absent", () => {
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

    it("configPath points at openspec-agent.json at the repository root", () => {
      assert.strictEqual(configPath(dir), join(dir, CONFIG_FILENAME));
    });
  });

  describe("malformed file", () => {
    it("falls back to defaults when the JSON is unparsable", () => {
      writeFileSync(configPath(dir), "{not json");
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.deepStrictEqual(flags, defaultFlags(DEFAULT_INTERVAL));
    });

    it("falls back to defaults when the content is not an object", () => {
      writeFileSync(configPath(dir), "[1, 2, 3]");
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.strictEqual(flags.pollIntervalMs, DEFAULT_INTERVAL);
    });

    it("ignores an invalid pollIntervalMs and keeps the default", () => {
      writeFileSync(
        configPath(dir),
        JSON.stringify({ pollIntervalMs: -5 })
      );
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.strictEqual(flags.pollIntervalMs, DEFAULT_INTERVAL);
    });

    it("ignores non-boolean feature values", () => {
      writeFileSync(
        configPath(dir),
        JSON.stringify({ features: { dashboard: "yes" } })
      );
      const flags = loadFlags(dir, DEFAULT_INTERVAL);
      assert.deepStrictEqual(flags.features, {});
    });
  });

  describe("well-formed file", () => {
    it("applies feature toggles and poll frequency overrides", () => {
      writeFileSync(
        configPath(dir),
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

    it("the webhook feature flag defaults to on and can be turned off", () => {
      const defaults = parseFlags("{}", DEFAULT_INTERVAL);
      assert.strictEqual(isFeatureEnabled(defaults, "webhook"), true);

      const off = parseFlags(
        JSON.stringify({ features: { webhook: false } }),
        DEFAULT_INTERVAL
      );
      assert.strictEqual(isFeatureEnabled(off, "webhook"), false);
    });
  });

  describe("leftover webhook section", () => {
    it("ignores a leftover webhook section and warns about the new env vars", () => {
      const warnings: string[] = [];
      const originalError = console.error;
      console.error = (message?: unknown) => {
        warnings.push(String(message));
      };
      let flags;
      try {
        flags = parseFlags(
          JSON.stringify({
            features: { dashboard: false },
            pollIntervalMs: 5_000,
            webhook: {
              smeeUrl: "https://smee.io/abc123",
              webhookSecret: "s3cret",
            },
          }),
          DEFAULT_INTERVAL
        );
      } finally {
        console.error = originalError;
      }
      // The rest of the file still applies; the webhook section is ignored.
      assert.strictEqual(flags.pollIntervalMs, 5_000);
      assert.strictEqual(isFeatureEnabled(flags, "dashboard"), false);
      assert.ok(
        warnings.some(
          (w) => w.includes("WEBHOOK_SMEE_URL") && w.includes("WEBHOOK_SECRET")
        ),
        `expected a migration warning naming the new env vars; got: ${warnings.join(" | ")}`
      );
    });

    it("ignores a non-object webhook section without failing", () => {
      const flags = parseFlags(
        JSON.stringify({ webhook: "https://smee.io/abc" }),
        DEFAULT_INTERVAL
      );
      assert.deepStrictEqual(flags, defaultFlags(DEFAULT_INTERVAL));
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
