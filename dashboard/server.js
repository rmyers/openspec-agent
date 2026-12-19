// Read-only status API for the openspec-agent dashboard.
//
// This server runs in its own container, separate from the agent polling loop.
// It only READS the agent's session state files (evidence.json, flags.json,
// memory.md, and per-issue session directories) and serves a static vanilla-JS
// page. It never imports agent code and never writes state: the sessions
// volume is mounted read-only in docker-compose.yml.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import express from "express";

const SESSIONS_DIR = process.env.SESSIONS_DIR || "/app/.pi/sessions";
const DEFAULT_POLL_INTERVAL_MS = Number.parseInt(
  process.env.POLL_INTERVAL || "60000",
  10
);
const PORT = Number.parseInt(process.env.DASHBOARD_PORT || "3001", 10);
const RECENT_ACTIVITY_LIMIT = 20;

const EVIDENCE_FILE_NAME = "evidence.json";
const FLAGS_FILE_NAME = "flags.json";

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
// does: flags.json wins when present and valid, otherwise the configured
// default. Read-only: the dashboard never writes flags.json.
function readPollIntervalMs(sessionsDir, fallbackMs) {
  const flags = readJsonFile(join(sessionsDir, FLAGS_FILE_NAME));
  if (
    typeof flags === "object" &&
    flags !== null &&
    typeof flags.pollIntervalMs === "number" &&
    Number.isInteger(flags.pollIntervalMs) &&
    flags.pollIntervalMs >= 0
  ) {
    return flags.pollIntervalMs;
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
    pollIntervalMs: readPollIntervalMs(sessionsDir, DEFAULT_POLL_INTERVAL_MS),
    activeIssues,
    recentActivity: collectComments(evidence),
  };
}

const app = express();

app.get("/api/status", (_req, res) => {
  res.json(buildStatus(SESSIONS_DIR));
});

app.use(express.static(join(process.cwd(), "public")));

app.listen(PORT, () => {
  console.log(`Status dashboard listening on port ${PORT}`);
});
