import { describe, it } from "node:test";
import assert from "node:assert";
import { resolveManagerModelName } from "../manager.js";
import { buildProviderModelIds } from "../agent.js";

describe("resolveManagerModelName", () => {
  it("uses the small model when configured", () => {
    assert.strictEqual(
      resolveManagerModelName({ modelName: "main-model", smallModelName: "small-model" }),
      "small-model"
    );
  });

  it("falls back to the main model when the small model is unset", () => {
    assert.strictEqual(
      resolveManagerModelName({ modelName: "main-model" }),
      "main-model"
    );
  });

  it("throws when no model is configured", () => {
    assert.throws(() => resolveManagerModelName({}), /MODEL_NAME/);
  });
});

describe("buildProviderModelIds", () => {
  it("registers only the main model when no small model is set", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "main-model" }),
      ["main-model"]
    );
  });

  it("registers both models when a small model is set", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "main-model", smallModelName: "small-model" }),
      ["main-model", "small-model"]
    );
  });

  it("dedupes when both model names are the same", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "same-model", smallModelName: "same-model" }),
      ["same-model"]
    );
  });

  it("throws when MODEL_NAME is missing", () => {
    assert.throws(() => buildProviderModelIds({}), /MODEL_NAME/);
  });
});
