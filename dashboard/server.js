// Read-only status API for the openspec-agent dashboard.
//
// This server runs in its own container, separate from the agent polling loop.
// It only READS the agent's session state files (evidence.json, memory.md,
// per-issue session directories) and the repo-root openspec-agent.json config
// file, and serves a static vanilla-JS page. It never imports agent code and
// never writes state: the sessions volume is mounted read-only in
// docker-compose.yml.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import crypto from "node:crypto";

const SESSIONS_DIR = process.env.SESSIONS_DIR || "/app/.pi/sessions";
const REPO_PATH = process.env.REPO_PATH || "/app/repo";
const DEFAULT_POLL_INTERVAL_MS = Number.parseInt(
  process.env.POLL_INTERVAL || "3600000",
  10
);
const PORT = Number.parseInt(process.env.DASHBOARD_PORT || "3001", 10);
const RECENT_ACTIVITY_LIMIT = 20;

const EVIDENCE_FILE_NAME = "evidence.json";
const CONFIG_FILE_NAME = "openspec-agent.json";

// Read the expected password from the environment. Fail closed if missing or empty.
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || "";
const PASSWORD_CONFIGURED = DASHBOARD_PASSWORD.length > 0;

// Session cookie name for authenticated users.
const SESSION_COOKIE_NAME = "dashboard_session";
const SESSION_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

// Store valid session tokens (in-memory for this implementation).
// In a production system, this would be a secure session store or JWT.
const validSessions = new Set();

// readJsonFile returns the parsed JSON at path, or null when the file is
// missing, unreadable, or unparsable. The dashboard never fails on a corrupt
// state file: it reports what it can see.
function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// fileMtimeIso returns the ISO timestamp of a file's last modification, or
// null when the file does not exist. The agent rewrites evidence.json on
// every poll, so its mtime is the last-poll signal.
function fileMtimeIso(path) {
  try {
    return statSync(path).mtime.toISOString();
  } catch {
    return null;
  }
}

// readPollIntervalMs resolves the current poll interval the same way the agent
// does: openspec-agent.json at the repository root wins when present and
// valid, otherwise the configured default. Read-only: the dashboard never
// writes the config file.
function readPollIntervalMs(repoPath, fallbackMs) {
  const config = readJsonFile(join(repoPath, CONFIG_FILE_NAME));
  if (
    typeof config === "object" &&
    config !== null &&
    typeof config.pollIntervalMs === "number" &&
    Number.isInteger(config.pollIntervalMs) &&
    config.pollIntervalMs >= 0
  ) {
    return config.pollIntervalMs;
  }
  return fallbackMs;
}

// isActiveIssue reports whether an issue carries agent-side work: an open
// (unmerged) pull request, or a local/remote issue branch.
function isActiveIssue(issue) {
  if (typeof issue !== "object" || issue === null) {
    return false;
  }
  const hasOpenPr =
    typeof issue.pr === "object" &&
    issue.pr !== null &&
    issue.pr.merged !== true;
  const hasBranch =
    typeof issue.branch === "object" &&
    issue.branch !== null &&
    Boolean(issue.branch.localSha || issue.branch.remoteSha);
  return hasOpenPr || hasBranch;
}

// summarizeIssue reduces one evidence entry to the fields the status view shows.
function summarizeIssue(number, issue) {
  const summary = {
    number,
    labels: Array.isArray(issue.labels) ? issue.labels : [],
  };
  if (typeof issue.pr === "object" && issue.pr !== null) {
    summary.pullRequest = {
      number: typeof issue.pr.number === "number" ? issue.pr.number : null,
      state: typeof issue.pr.state === "string" ? issue.pr.state : null,
      isDraft: issue.pr.isDraft === true,
      reviewDecision:
        typeof issue.pr.reviewDecision === "string"
          ? issue.pr.reviewDecision
          : null,
    };
  } else {
    summary.pullRequest = null;
  }
  if (typeof issue.branch === "object" && issue.branch !== null) {
    summary.branch = {
      localSha:
        typeof issue.branch.localSha === "string"
          ? issue.branch.localSha
          : null,
      remoteSha:
        typeof issue.branch.remoteSha === "string"
          ? issue.branch.remoteSha
          : null,
    };
  } else {
    summary.branch = { localSha: null, remoteSha: null };
  }
  return summary;
}

// collectComments flattens issue and PR comments into one activity stream.
// Evidence carries only identifiers, authors, and timestamps — never bodies.
function collectComments(evidence) {
  const comments = [];
  if (
    typeof evidence !== "object" ||
    evidence === null ||
    typeof evidence.issues !== "object" ||
    evidence.issues === null
  ) {
    return comments;
  }
  for (const [key, issue] of Object.entries(evidence.issues)) {
    const issueNumber = Number(key);
    if (Array.isArray(issue.comments)) {
      for (const comment of issue.comments) {
        comments.push({
          kind: "issue-comment",
          issue: issueNumber,
          author: typeof comment.author === "string" ? comment.author : "",
          createdAt:
            typeof comment.createdAt === "string" ? comment.createdAt : null,
        });
      }
    }
    if (Array.isArray(issue.prComments)) {
      for (const comment of issue.prComments) {
        comments.push({
          kind: "pr-comment",
          issue: issueNumber,
          author: typeof comment.author === "string" ? comment.author : "",
          createdAt:
            typeof comment.createdAt === "string" ? comment.createdAt : null,
        });
      }
    }
    if (Array.isArray(issue.prReviewComments)) {
      for (const comment of issue.prReviewComments) {
        comments.push({
          kind: "pr-review-comment",
          issue: issueNumber,
          author: typeof comment.author === "string" ? comment.author : "",
          createdAt:
            typeof comment.createdAt === "string" ? comment.createdAt : null,
        });
      }
    }
  }
  comments.sort((a, b) => {
    const aTime = a.createdAt ?? "";
    const bTime = b.createdAt ?? "";
    if (aTime === bTime) {
      return 0;
    }
    return aTime < bTime ? 1 : -1;
  });
  return comments.slice(0, RECENT_ACTIVITY_LIMIT);
}

// verifyPassword checks the provided password against the expected password
// using a timing-safe comparison. Returns true if they match.
export function verifyPassword(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") {
    return false;
  }
  if (provided.length !== expected.length) {
    return false;
  }
  // Use crypto.timingSafeEqual for constant-time comparison
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

// generateSessionToken creates a cryptographically secure random token.
export function generateSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

// buildStatus aggregates the read-only status view from the agent's session
// state files: last poll time, current poll interval, active issues, and
// recent activity. Pure reader — it never writes and never imports agent code.
export function buildStatus(sessionsDir) {
  const evidencePath = join(sessionsDir, EVIDENCE_FILE_NAME);
  const evidence = readJsonFile(evidencePath);
  const issues =
    typeof evidence === "object" &&
    evidence !== null &&
    typeof evidence.issues === "object" &&
    evidence.issues !== null
      ? evidence.issues
      : {};

  const activeIssues = {};
  for (const [key, issue] of Object.entries(issues)) {
    if (isActiveIssue(issue)) {
      activeIssues[key] = summarizeIssue(Number(key), issue);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    lastPollTime: fileMtimeIso(evidencePath),
    pollIntervalMs: readPollIntervalMs(REPO_PATH, DEFAULT_POLL_INTERVAL_MS),
    activeIssues,
    recentActivity: collectComments(evidence),
  };
}

// Middleware to check if the request is authenticated.
// Returns true if authenticated, false otherwise (and sends 401 response).
function isAuthenticated(req, res) {
  const cookies = req.headers.cookie || "";
  const sessionMatch = cookies.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  if (!sessionMatch) {
    res.status(401).json({ error: "Authentication required" });
    return false;
  }
  const token = sessionMatch[1];
  if (!validSessions.has(token)) {
    res.status(401).json({ error: "Invalid or expired session" });
    return false;
  }
  return true;
}

const app = express();

// Parse JSON bodies for login endpoint.
app.use(express.json());

// Login endpoint: verify password and issue session cookie.
app.post("/api/login", (req, res) => {
  // Fail closed if password is not configured.
  if (!PASSWORD_CONFIGURED) {
    return res.status(503).json({ error: "Dashboard not configured" });
  }

  const { password } = req.body || {};
  if (typeof password !== "string" || password.length === 0) {
    return res.status(400).json({ error: "Password required" });
  }

  if (!verifyPassword(password, DASHBOARD_PASSWORD)) {
    return res.status(401).json({ error: "Invalid password" });
  }

  // Generate session token and add to valid sessions.
  const token = generateSessionToken();
  validSessions.add(token);

  // Set HttpOnly cookie.
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
    sameSite: "strict",
  });

  res.json({ success: true });
});

// Auth middleware: gate all routes except login.
app.use((req, res, next) => {
  // Fail closed if password is not configured.
  if (!PASSWORD_CONFIGURED) {
    return res.status(503).json({ error: "Dashboard not configured" });
  }

  // Allow login endpoint without authentication.
  if (req.path === "/api/login" && req.method === "POST") {
    return next();
  }

  // Check authentication for all other routes.
  if (!isAuthenticated(req, res)) {
    return;
  }

  next();
});

app.get("/api/status", (_req, res) => {
  res.json(buildStatus(SESSIONS_DIR));
});

app.use(express.static(join(process.cwd(), "public")));

// Only start the server if this module is run directly, not when imported.
const isMainModule = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMainModule) {
  app.listen(PORT, () => {
    console.log(`Status dashboard listening on port ${PORT}`);
  });
}

export { app };
