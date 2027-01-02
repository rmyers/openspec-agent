import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * openspec-agent.json is the control surface for feature flags and poll
 * frequency: feature enable/disable toggles and an optional poll frequency
 * override. The file lives at the repository root so end users can configure
 * the agent by editing the repo. Webhook intake settings are not carried
 * here: they come from the WEBHOOK_SMEE_URL and WEBHOOK_SECRET environment
 * variables (see the webhook-intake capability).
 *
 * A missing or malformed file falls back to defaults (all features on, the
 * configured poll interval) with a warning — the config layer can never
 * wedge the agent.
 */

export interface PollingFlags {
  /** Feature toggles; a feature not listed here is enabled. */
  features: Record<string, boolean>;
  /** Effective poll frequency in milliseconds; 0 disables polling entirely. */
  pollIntervalMs: number;
}

export const CONFIG_FILENAME = "openspec-agent.json";

// When the config turns polling off (pollIntervalMs: 0), the loop stays alive
// and re-reads the file on this fixed interval instead of spinning.
export const FLAGS_OFF_RECHECK_INTERVAL_MS = 30_000;

/** Path of the config file at the repository root. */
export function configPath(repoPath: string): string {
  return join(repoPath, CONFIG_FILENAME);
}

/** Default config: all features on, the given poll interval. */
export function defaultFlags(defaultPollIntervalMs: number): PollingFlags {
  return { features: {}, pollIntervalMs: defaultPollIntervalMs };
}

function warn(message: string): void {
  console.error(`Warning: ${message}`);
}

/**
 * Parse and validate openspec-agent.json content. Malformed content
 * (unparsable JSON, unknown keys, non-boolean feature values, or a negative
 * or invalid poll interval) falls back to defaults or is ignored per-key
 * with a warning. A leftover "webhook" section from the previous layout is
 * ignored with a migration warning naming the replacement environment
 * variables.
 */
export function parseFlags(raw: string, defaultPollIntervalMs: number): PollingFlags {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn(`${CONFIG_FILENAME} is not valid JSON; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warn(`${CONFIG_FILENAME} is not a JSON object; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }

  const record = parsed as Record<string, unknown>;
  const flags = defaultFlags(defaultPollIntervalMs);

  for (const key of Object.keys(record)) {
    if (key === "features" || key === "pollIntervalMs") {
      continue;
    }
    if (key === "webhook") {
      warn(
        `${CONFIG_FILENAME}: "webhook" section is no longer read; webhook settings moved to the WEBHOOK_SMEE_URL and WEBHOOK_SECRET environment variables; ignoring it`
      );
      continue;
    }
    warn(`${CONFIG_FILENAME}: ignoring unknown key "${key}"`);
  }

  if (record.features !== undefined) {
    if (
      typeof record.features !== "object" ||
      record.features === null ||
      Array.isArray(record.features)
    ) {
      warn(`${CONFIG_FILENAME}: "features" must be an object; ignoring it`);
    } else {
      const features: Record<string, boolean> = {};
      for (const [name, value] of Object.entries(record.features as Record<string, unknown>)) {
        if (typeof value !== "boolean") {
          warn(`${CONFIG_FILENAME}: feature "${name}" must be a boolean; ignoring it`);
          continue;
        }
        features[name] = value;
      }
      flags.features = features;
    }
  }

  if (record.pollIntervalMs !== undefined) {
    if (
      typeof record.pollIntervalMs !== "number" ||
      !Number.isInteger(record.pollIntervalMs) ||
      record.pollIntervalMs < 0
    ) {
      warn(`${CONFIG_FILENAME}: "pollIntervalMs" must be a non-negative integer; ignoring it`);
    } else {
      flags.pollIntervalMs = record.pollIntervalMs;
    }
  }

  return flags;
}

/**
 * Returns whether a feature is enabled: a feature listed as false is disabled;
 * an unlisted feature defaults to enabled.
 */
export function isFeatureEnabled(flags: PollingFlags, feature: string): boolean {
  return flags.features[feature] !== false;
}

/**
 * Returns the milliseconds the polling loop should wait before its next cycle.
 * A poll interval of 0 means polling is off; the loop then re-checks the
 * config file on a small fixed interval so it never spins.
 */
export function effectiveWaitMs(flags: PollingFlags): number {
  return flags.pollIntervalMs > 0
    ? flags.pollIntervalMs
    : FLAGS_OFF_RECHECK_INTERVAL_MS;
}

/**
 * Read openspec-agent.json from the repository root. A missing or malformed
 * file falls back to defaults with a warning.
 */
export function loadFlags(repoPath: string, defaultPollIntervalMs: number): PollingFlags {
  const path = configPath(repoPath);
  if (!existsSync(path)) {
    warn(`${CONFIG_FILENAME} not found at ${path}; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }
  try {
    return parseFlags(readFileSync(path, "utf8"), defaultPollIntervalMs);
  } catch (err) {
    warn(`Could not read ${CONFIG_FILENAME}: ${err instanceof Error ? err.message : err}`);
    return defaultFlags(defaultPollIntervalMs);
  }
}
