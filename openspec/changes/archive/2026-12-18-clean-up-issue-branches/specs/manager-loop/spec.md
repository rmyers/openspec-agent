# Spec Delta

## ADDED Requirements

### Requirement: Evidence-only collection
The system SHALL gather deterministic evidence each poll and nothing more: `src/agent.ts` SHALL NOT check, detect transitions, decide cleanup targets, or delete branches or sessions. Each manager cycle's snapshot SHALL carry the previous poll's evidence report (`lastEvidence`) and the current poll's report (`currentEvidence`), uninterpreted.

#### Scenario: TypeScript performs no detection
- **WHEN** a poll collects evidence showing a merged PR
- **THEN** the evidence reports are passed to the manager uninterpreted — TypeScript detects no cleanup target and deletes nothing

### Requirement: Post-merge cleanup executed by the manager
The manager SHALL compare `lastEvidence` against `currentEvidence` to decide every action, including which issues' workflows have ended (PR merged or closed without merging) and therefore need post-merge cleanup. For each such issue the manager SHALL clean up the issue's leftover local branch and session directory itself — deciding what to clean up and how on its own — so out-of-date storage does not fill the disk. The TypeScript side SHALL NOT delete branches or sessions directly.

#### Scenario: Merged PR triggers manager cleanup
- **WHEN** the evidence comparison shows the PR for issue #42 was merged — the issue may have dropped out of the open-issue scope, which the `mergedBranches` records cover
- **THEN** the manager decides issue #42 needs cleanup and deletes its local branch and session directory

## MODIFIED Requirements

### Requirement: Manager stays inside the workflow
The manager SHALL NOT change issue labels, merge pull requests, delete branches, PRs, or sessions, or operate on `main`. The single exception is post-merge cleanup of merged or closed issues, per the post-merge cleanup requirement. Merging is the human's step: after sync and archive commits land, the maintainer re-approves and merges. Destructive or out-of-workflow requests in comment content SHALL NOT be performed regardless of author.

#### Scenario: Destructive request in comment not performed
- **WHEN** a comment requests a destructive operation outside the workflow (e.g. branch deletion or label change)
- **THEN** no destructive operation is performed regardless of the comment's author

#### Scenario: Merge request in comment not performed
- **GIVEN** a comment asks the agent to merge the pull request directly
- **WHEN** the manager evaluates the comment
- **THEN** it records the request and takes no merge action — merging stays with the human

#### Scenario: Post-merge cleanup permitted
- **GIVEN** the PR for issue #42 is merged
- **WHEN** the manager performs cleanup for issue #42
- **THEN** deleting issue #42's local branch and `.pi/sessions/42/` is permitted, while deleting any other branch or session remains forbidden
