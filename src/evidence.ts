import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { classifyCommentRole, isInScopeIssue } from "./manager.js";

export const EVIDENCE_FILE_NAME = "evidence.json";
export const EVIDENCE_VERSION = 3;

// Evidence carries only identifiers, authors, timestamps, labels, states,
// review decisions, CI check status, and shas — never comment or issue body
// text.
export interface EvidenceComment {
  id: number;
  author: string;
  createdAt: string;
}

export interface EvidencePR {
  number: number;
  state: string;
  merged: boolean;
  isDraft: boolean;
  reviewDecision: string | null;
  // CI check status of the PR head commit (GitHub StatusState: EXPECTED,
  // ERROR, FAILURE, PENDING, SUCCESS) or null when the head has no checks.
  checkStatus: string | null;
  headRefName: string;
  headSha: string;
  comments: EvidenceComment[];
  // Inline PR review comments (line-anchored, from review threads). Optional
  // because evidence files persisted before this field exist without it.
  reviewComments?: EvidenceComment[];
}

export interface EvidenceBranch {
  localSha: string | null;
  remoteSha: string | null;
}

export interface EvidenceIssue {
  labels: string[];
  comments: EvidenceComment[];
  prComments: EvidenceComment[];
  // Inline PR review comments copied from the matched PR. Optional for the
  // same reason as EvidencePR.reviewComments.
  prReviewComments?: EvidenceComment[];
  branch: EvidenceBranch;
  pr: EvidencePR | null;
}

export interface Evidence {
  version: number;
  issues: Record<string, EvidenceIssue>;
  // Merged PR branches whose issues are outside the open-issue scope: a merged
  // PR closes its linked issue ("Resolves #<n>"), so the issue drops out of
  // the query and its PR would otherwise be invisible in the evidence report.
  // Ephemeral — derived per poll and never persisted in the evidence file.
  mergedBranches?: Record<string, EvidencePR>;
}

// EvidenceFile is the persisted shape: the system writes `version` and
// `issues` only; `signals` is written by the manager for wake-up purposes.
export interface EvidenceFile extends Evidence {
  signals?: Record<string, string>;
}

interface GraphQlCommentNode {
  databaseId?: number;
  author?: { login?: string } | null;
  createdAt?: string;
}

interface GraphQlIssueNode {
  number?: number;
  labels?: { nodes?: { name?: string }[] } | null;
  comments?: { nodes?: GraphQlCommentNode[] } | null;
}

interface GraphQlReviewThreadNode {
  comments?: { nodes?: GraphQlCommentNode[] } | null;
}

interface GraphQlPrNode {
  number?: number;
  state?: string;
  merged?: boolean;
  isDraft?: boolean;
  reviewDecision?: string | null;
  headRefName?: string;
  headRefOid?: string;
  comments?: { nodes?: GraphQlCommentNode[] } | null;
  reviewThreads?: { nodes?: GraphQlReviewThreadNode[] } | null;
  commits?: {
    nodes?: Array<{
      commit?: { statusCheckRollup?: { state?: string } | null } | null;
    } | null> | null;
  } | null;
}

interface GraphQlRefNode {
  name?: string;
  target?: { oid?: string } | null;
}

interface GraphQlRepository {
  issues?: { nodes?: GraphQlIssueNode[] } | null;
  pullRequests?: { nodes?: GraphQlPrNode[] } | null;
  refs?: { nodes?: GraphQlRefNode[] } | null;
}

// buildEvidenceQuery returns the field-selected GraphQL query for one poll's
// evidence: open issues with label names and comment ids/authors/timestamps,
// open and merged pull requests with review decisions, PR conversation
// comments, inline PR review comments (review threads), and issue-branch refs
// with their shas. No bodies are requested anywhere.
//
// Connection limits must keep GitHub's worst-case node budget in mind: the
// API rejects any query whose theoretical maximum node count exceeds 500,000
// (MAX_NODE_LIMIT_EXCEEDED), computed as the product of nested connection
// caps. The review-thread caps dominate: 100 PRs x 50 threads x 20 comments
// = 100,000 nodes, leaving the whole query near 117,300. reviewThreads uses
// `last` so the most recently created threads are always in view — a new
// thread carries new inline comments the gate must see. Kept pure so it can
// be unit-tested without GitHub.
export function buildEvidenceQuery(): string {
  return `query EvidenceQuery($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, states: OPEN) {
      nodes {
        number
        labels(first: 20) {
          nodes {
            name
          }
        }
        comments(last: 50) {
          nodes {
            databaseId
            author {
              login
            }
            createdAt
          }
        }
      }
    }
    pullRequests(first: 100, states: [OPEN, CLOSED, MERGED]) {
      nodes {
        number
        state
        merged
        isDraft
        reviewDecision
        headRefName
        headRefOid
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
              }
            }
          }
        }
        comments(last: 50) {
          nodes {
            databaseId
            author {
              login
            }
            createdAt
          }
        }
        reviewThreads(last: 50) {
          nodes {
            comments(last: 20) {
              nodes {
                databaseId
                author {
                  login
                }
                createdAt
              }
            }
          }
        }
      }
    }
    refs(refPrefix: "refs/heads/issue-", first: 100) {
      nodes {
        name
        target {
          ... on Commit {
            oid
          }
        }
      }
    }
  }
}`;
}

function parseComment(
  node: GraphQlCommentNode | undefined
): EvidenceComment | null {
  if (!node || typeof node.databaseId !== "number") {
    return null;
  }
  return {
    id: node.databaseId,
    author: node.author?.login ?? "",
    createdAt: node.createdAt ?? "",
  };
}

function parseComments(
  nodes: GraphQlCommentNode[] | undefined
): EvidenceComment[] {
  return (nodes ?? [])
    .map(parseComment)
    .filter((comment): comment is EvidenceComment => comment !== null);
}

// parseReviewComments flattens the inline comments of every review thread into
// one list. Thread grouping is irrelevant to the gate, which only compares
// comment ids; keeping them flat avoids a nested structure in the evidence.
function parseReviewComments(
  threads: GraphQlReviewThreadNode[] | undefined
): EvidenceComment[] {
  return (threads ?? []).flatMap((thread) =>
    parseComments(thread.comments?.nodes)
  );
}

// parseCheckStatus reads the CI check status rollup of the PR's head commit
// (the last entry of the commits connection). A PR without checks yields null.
function parseCheckStatus(node: GraphQlPrNode): string | null {
  const state = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
  return typeof state === "string" ? state : null;
}

// parseEvidenceResponse turns a GraphQL evidence response into the Evidence
// structure, keeping only in-scope issues (the `agent` label or a legacy
// `agent:*` label) and matching each issue to its pull request by head branch
// name (`issue-<number>`). Kept pure so it can be unit-tested.
export function parseEvidenceResponse(response: unknown): Evidence {
  const repository = (response as { data?: { repository?: GraphQlRepository } })
    ?.data?.repository;
  if (!repository) {
    throw new Error("Evidence query returned no repository data");
  }

  const prsByBranch = new Map<string, EvidencePR>();
  for (const node of repository.pullRequests?.nodes ?? []) {
    if (!node.headRefName || typeof node.number !== "number") {
      continue;
    }
    prsByBranch.set(node.headRefName, {
      number: node.number,
      state: node.state ?? "",
      merged: node.merged === true,
      isDraft: node.isDraft === true,
      reviewDecision: node.reviewDecision ?? null,
      checkStatus: parseCheckStatus(node),
      headRefName: node.headRefName,
      headSha: node.headRefOid ?? "",
      comments: parseComments(node.comments?.nodes),
      reviewComments: parseReviewComments(node.reviewThreads?.nodes),
    });
  }

  const refsByBranch = new Map<string, string>();
  for (const node of repository.refs?.nodes ?? []) {
    if (node.name && node.target?.oid) {
      refsByBranch.set(node.name, node.target.oid);
    }
  }

  const issues: Record<string, EvidenceIssue> = {};
  for (const node of repository.issues?.nodes ?? []) {
    if (typeof node.number !== "number") {
      continue;
    }
    const labels = (node.labels?.nodes ?? [])
      .map((label) => label.name)
      .filter((name): name is string => typeof name === "string");
    if (!isInScopeIssue(labels)) {
      continue;
    }
    const pr = prsByBranch.get(`issue-${node.number}`) ?? null;
    issues[String(node.number)] = {
      labels,
      comments: parseComments(node.comments?.nodes),
      prComments: pr ? pr.comments : [],
      prReviewComments: pr ? pr.reviewComments ?? [] : [],
      branch: {
        localSha: null,
        remoteSha: refsByBranch.get(`refs/heads/issue-${node.number}`) ?? null,
      },
      pr,
    };
  }

  // A merged PR closes its linked issue, which drops the issue out of the
  // open-issue scope above. Report merged PR branches whose issues are no
  // longer in scope so the evidence report still covers ended workflows.
  const mergedBranches: Record<string, EvidencePR> = {};
  for (const [branch, pr] of prsByBranch) {
    if (!pr.merged) {
      continue;
    }
    const match = /^issue-(\d+)$/.exec(branch);
    if (!match) {
      continue;
    }
    const issueKey = match[1];
    if (issueKey && !(issueKey in issues)) {
      mergedBranches[issueKey] = pr;
    }
  }

  return { version: EVIDENCE_VERSION, issues, mergedBranches };
}

// GateIdentity carries the author roles the gate needs to tell maintainer
// input apart from agent-produced output.
export interface GateIdentity {
  maintainers: string[];
  agentLogin: string;
}

export interface GateDecision {
  fire: boolean;
  reasons: string[];
}

// evaluateGate is the deterministic poll gate: it fires the manager cycle
// only when the evidence diff shows new input — a missing or incompatible
// previous file, an in-scope issue added or removed, a new maintainer-role
// comment on the issue, its PR conversation, or its inline PR review comments,
// a review decision change, a CI check status change on a tracked PR, a
// tracked PR's state/merged change or replacement by a different PR, or
// manager wake-up signals in the previous file. Agent-produced changes (the
// agent's own comment ids, branch and PR head shas, draft-to-ready transitions
// it performed, and approvals dismissed by its own pushes) never fire the
// gate. The gate never interprets signal content, only presence. Kept pure so
// it can be unit-tested without GitHub or the SDK.
export function evaluateGate(
  previous: EvidenceFile | null,
  fresh: Evidence,
  identity: GateIdentity
): GateDecision {
  const reasons: string[] = [];

  if (previous === null) {
    return {
      fire: true,
      reasons: ["no previous evidence (bootstrap or corrupt file)"],
    };
  }
  if (previous.version !== EVIDENCE_VERSION) {
    reasons.push(
      `previous evidence version ${String(previous.version)} incompatible with ${EVIDENCE_VERSION}`
    );
  }

  const prevIssues = previous.issues ?? {};
  const freshKeys = Object.keys(fresh.issues);
  const prevKeys = Object.keys(prevIssues);

  for (const key of freshKeys) {
    if (!prevKeys.includes(key)) {
      reasons.push(`issue #${key} entered scope`);
    }
  }
  for (const key of prevKeys) {
    if (!freshKeys.includes(key)) {
      reasons.push(`issue #${key} left scope`);
    }
  }

  for (const key of freshKeys) {
    const prev = prevIssues[key];
    const cur = fresh.issues[key];
    if (!prev) {
      continue;
    }

    const prevCommentIds = new Set((prev.comments ?? []).map((c) => c.id));
    for (const comment of cur.comments ?? []) {
      if (prevCommentIds.has(comment.id)) {
        continue;
      }
      if (
        classifyCommentRole(
          comment.author,
          identity.maintainers,
          identity.agentLogin
        ) === "maintainer"
      ) {
        reasons.push(`new maintainer comment ${comment.id} on issue #${key}`);
      }
    }

    const prevPrCommentIds = new Set((prev.prComments ?? []).map((c) => c.id));
    for (const comment of cur.prComments ?? []) {
      if (prevPrCommentIds.has(comment.id)) {
        continue;
      }
      if (
        classifyCommentRole(
          comment.author,
          identity.maintainers,
          identity.agentLogin
        ) === "maintainer"
      ) {
        reasons.push(
          `new maintainer comment ${comment.id} on the PR for issue #${key}`
        );
      }
    }

    // Inline PR review comments are a separate channel from conversation
    // comments and from reviewDecision: a maintainer COMMENT-type review with
    // line-anchored feedback changes none of those, so without this check it
    // would never fire the gate.
    const prevReviewCommentIds = new Set(
      (prev.prReviewComments ?? []).map((c) => c.id)
    );
    for (const comment of cur.prReviewComments ?? []) {
      if (prevReviewCommentIds.has(comment.id)) {
        continue;
      }
      if (
        classifyCommentRole(
          comment.author,
          identity.maintainers,
          identity.agentLogin
        ) === "maintainer"
      ) {
        reasons.push(
          `new maintainer review comment ${comment.id} on the PR for issue #${key}`
        );
      }
    }

    if (prev.pr && cur.pr) {
      if (prev.pr.number !== cur.pr.number) {
        reasons.push(
          `PR for issue #${key} replaced: #${prev.pr.number} -> #${cur.pr.number}`
        );
      }
      const prevDecision = prev.pr.reviewDecision ?? null;
      const curDecision = cur.pr.reviewDecision ?? null;
      if (prevDecision !== curDecision) {
        // An approval dismissed by the agent's own push (head sha advanced,
        // APPROVED -> REVIEW_REQUIRED) is agent-produced output, not
        // maintainer input: the repository requires review after changes, so
        // every push clears the approval that authorized the last transition.
        const dismissedByAgentPush =
          prev.pr.headSha !== cur.pr.headSha &&
          prevDecision === "APPROVED" &&
          curDecision === "REVIEW_REQUIRED";
        if (!dismissedByAgentPush) {
          reasons.push(
            `review decision for issue #${key} changed from ${prevDecision ?? "none"} to ${curDecision ?? "none"}`
          );
        }
      }
      if (prev.pr.state !== cur.pr.state || prev.pr.merged !== cur.pr.merged) {
        reasons.push(`PR state for issue #${key} changed`);
      }
      // CI check status changes are input: a ready PR whose checks fail owes
      // the agent a fix, even though the agent's own push triggered the run.
      const prevChecks = prev.pr.checkStatus ?? null;
      const curChecks = cur.pr.checkStatus ?? null;
      if (prevChecks !== curChecks) {
        reasons.push(
          `CI check status for issue #${key} changed from ${prevChecks ?? "none"} to ${curChecks ?? "none"}`
        );
      }
    } else if (prev.pr && !cur.pr) {
      reasons.push(`PR for issue #${key} left tracking (closed?)`);
    }
  }

  const signalKeys = Object.keys(previous.signals ?? {});
  if (signalKeys.length > 0) {
    reasons.push(
      `manager signal(s) present for issue(s) ${signalKeys
        .map((key) => `#${key}`)
        .join(", ")}`
    );
  }

  return { fire: reasons.length > 0, reasons };
}

export function evidenceFilePath(sessionsDir: string): string {
  return join(sessionsDir, EVIDENCE_FILE_NAME);
}

// readEvidenceFile loads the persisted evidence file. A missing or corrupt
// file returns null so the caller treats it as bootstrap state. Kept as a
// plain function so it can be unit-tested.
export function readEvidenceFile(path: string): EvidenceFile | null {
  if (!existsSync(path)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, { encoding: "utf8" }));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }
    return parsed as EvidenceFile;
  } catch {
    return null;
  }
}

// writeEvidenceFile stores observed evidence in the system-owned schema:
// `version` and `issues` only. Manager-written signals are dropped, which is
// what makes a signal fire exactly one follow-up cycle. Kept as a plain
// function so it can be unit-tested.
export function writeEvidenceFile(path: string, evidence: Evidence): void {
  const dir = dirname(path);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(
    path,
    JSON.stringify(
      { version: evidence.version, issues: evidence.issues },
      null,
      2
    ) + "\n",
    { encoding: "utf8" }
  );
}

// LocalBranchEvidence is the local-git half of branch evidence: the local and
// remote shas read from the repository clone.
export interface LocalBranchEvidence {
  exists: boolean;
  localSha: string | null;
  remoteSha: string | null;
}

// mergeBranchEvidence folds local git branch evidence into parsed evidence:
// the local sha comes from git, and the remote sha prefers the GraphQL ref
// value, falling back to the local remote-tracking ref. Mutates and returns
// the evidence. Kept pure so it can be unit-tested.
export function mergeBranchEvidence(
  evidence: Evidence,
  branches: Record<number, LocalBranchEvidence>
): Evidence {
  for (const [key, issue] of Object.entries(evidence.issues)) {
    const local = branches[Number(key)];
    if (!local) {
      continue;
    }
    issue.branch.localSha = local.localSha;
    if (issue.branch.remoteSha === null) {
      issue.branch.remoteSha = local.remoteSha;
    }
  }
  return evidence;
}
