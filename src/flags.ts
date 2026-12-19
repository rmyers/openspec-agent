import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * flags.json is the single control surface for polling behavior: feature
 * enable/disable toggles and an optional poll frequency override. The file
 * lives in the shared sessions directory so both the dashboard container and
 * the polling agent can read it.
 *
 * A missing or malformed file falls back to defaults (all features on and the
 * configured poll interval) with a warning — the flags layer can never wedge
 * the agent.
 */

export interface PollingFlags {
  /** Feature toggles; a feature not listed here is enabled. */
  features: Record<string, boolean>;
  /** Effective poll frequency in milliseconds; 0 disables polling entirely. */
  pollIntervalMs: number;
}

export const FLAGS_FILENAME = "flags.json";

// When flags.json turns polling off (pollIntervalMs: 0), the loop stays alive
// and re-reads the file on this fixed interval instead of spinning.
export const FLAGS_OFF_RECHECK_INTERVAL_MS = 30_000;

/** Path of the flags file inside a sessions directory. */
export function flagsPath(sessionsDir: string): string {
  return join(sessionsDir, FLAGS_FILENAME);
}

/** Default flags: all features on, the given poll interval. */
export function defaultFlags(defaultPollIntervalMs: number): PollingFlags {
  return { features: {}, pollIntervalMs: defaultPollIntervalMs };
}

function warn(message: string): void {
  console.error(`Warning: ${message}`);
}

/**
 * Parse and validate flags.json content. Malformed content (unparsable JSON,
 * unknown keys, non-boolean feature values, or a negative/invalid poll
 * interval) falls back to defaults with a warning.
 */
export function parseFlags(raw: string, defaultPollIntervalMs: number): PollingFlags {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn(`${FLAGS_FILENAME} is not valid JSON; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warn(`${FLAGS_FILENAME} is not a JSON object; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }

  const record = parsed as Record<string, unknown>;
  const flags = defaultFlags(defaultPollIntervalMs);

  for (const key of Object.keys(record)) {
    if (key === "features" || key === "pollIntervalMs") {
      continue;
    }
    warn(`${FLAGS_FILENAME}: ignoring unknown key "${key}"`);
  }

  if (record.features !== undefined) {
    if (
      typeof record.features !== "object" ||
      record.features === null ||
      Array.isArray(record.features)
    ) {
      warn(`${FLAGS_FILENAME}: "features" must be an object; ignoring it`);
    } else {
      const features: Record<string, boolean> = {};
      for (const [name, value] of Object.entries(record.features as Record<string, unknown>)) {
        if (typeof value !== "boolean") {
          warn(`${FLAGS_FILENAME}: feature "${name}" must be a boolean; ignoring it`);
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
      warn(`${FLAGS_FILENAME}: "pollIntervalMs" must be a non-negative integer; ignoring it`);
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
 * A poll interval of 0 means polling is off; the loop then re-checks the flags
 * file on a small fixed interval so it never spins.
 */
export function effectiveWaitMs(flags: PollingFlags): number {
  return flags.pollIntervalMs > 0
    ? flags.pollIntervalMs
    : FLAGS_OFF_RECHECK_INTERVAL_MS;
}

/**
 * Read flags.json from the given sessions directory. A missing or malformed
 * file falls back to defaults with a warning.
 */
export function loadFlags(sessionsDir: string, defaultPollIntervalMs: number): PollingFlags {
  const path = flagsPath(sessionsDir);
  if (!existsSync(path)) {
    warn(`${FLAGS_FILENAME} not found at ${path}; using default flags`);
    return defaultFlags(defaultPollIntervalMs);
  }
  try {
    return parseFlags(readFileSync(path, "utf8"), defaultPollIntervalMs);
  } catch (err) {
    warn(`Could not read ${FLAGS_FILENAME}: ${err instanceof Error ? err.message : err}`);
    return defaultFlags(defaultPollIntervalMs);
  }
}
