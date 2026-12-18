# Spec Delta

## MODIFIED Requirements

### Requirement: Collect minimal evidence each poll
The agent SHALL collect per-poll evidence through a field-selected query that returns only: issue numbers, label names, comment ids with author logins and timestamps on issues and pull requests, PR number/state/merged/draft/reviewDecision/head branch/head sha, the CI check status of the PR head commit, and issue-branch refs with their shas; plus local branch shas. It SHALL NOT fetch comment or issue bodies, or read `agent-status:` tags.

#### Scenario: Idle poll fetches ids and shas only
- **WHEN** a poll collects evidence
- **THEN** the collected data contains identifiers, authors, timestamps, labels, states, review decisions, CI check status, and shas — no comment or issue body text

#### Scenario: Evidence carries stable identifiers
- **GIVEN** an issue has comments, a pull request with reviews, and check runs on its head commit
- **WHEN** evidence is collected
- **THEN** each comment is represented by its GitHub comment id, author login, and timestamp, each pull request by its state, merged flag, draft flag, review decision, and head sha, and the PR head by its CI check status

### Requirement: Gate manager cycles on the evidence diff
The agent SHALL run a manager cycle only when the evidence diff shows new input: a new maintainer comment on an issue or PR, a review decision change, a PR state or merged change, a CI check status change on a tracked PR, a tracked PR replacement, an in-scope issue added or removed, or manager signals. Otherwise it SHALL skip the cycle, log one line, and make no LLM calls. Agent-produced changes SHALL NOT fire the gate.

#### Scenario: Idle poll skips the manager
- **GIVEN** no maintainer comments, review decision changes, pull request state changes, CI check status changes, PR replacements, issue additions or removals, or signals since the previous poll
- **WHEN** the agent polls
- **THEN** no manager session starts and the poll logs that it was skipped

#### Scenario: New maintainer issue comment fires the manager
- **GIVEN** a maintainer has commented on an agent-labeled issue since the previous poll
- **WHEN** the agent polls
- **THEN** a manager cycle runs and the snapshot carries the new comment

#### Scenario: PR approval fires the manager
- **GIVEN** a tracked pull request's review decision changed to approved since the previous poll
- **WHEN** the agent polls
- **THEN** a manager cycle runs

#### Scenario: PR state change fires the manager
- **GIVEN** a tracked pull request changed state or merged since the previous poll
- **WHEN** the agent polls
- **THEN** a manager cycle runs

#### Scenario: CI failure fires the manager
- **GIVEN** a tracked ready-for-review PR's CI check status changed to failing since the previous poll
- **WHEN** the agent polls
- **THEN** a manager cycle runs and the snapshot carries the failing check status

#### Scenario: PR replacement fires the manager
- **GIVEN** the pull request tracked for an issue was closed and a different pull request now tracks the same issue branch, with otherwise identical state
- **WHEN** the agent polls
- **THEN** a manager cycle runs

#### Scenario: Agent-produced changes do not fire the gate
- **GIVEN** a worker pushed commits, the manager marked its own PR ready, and an approval was dismissed by that push, with no maintainer activity or check-status change
- **WHEN** the agent polls
- **THEN** no manager session starts, since agent comment ids, head shas, draft-to-ready transitions, and dismissed approvals are agent-produced outputs
