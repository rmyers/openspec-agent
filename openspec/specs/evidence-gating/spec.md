# evidence-gating Specification

## Purpose

Decides deterministically, in TypeScript, whether a poll has new input: it collects minimal GitHub and git evidence (ids, authors, timestamps, states, review decisions, and shas only), persists a diffable evidence file, gates the manager LLM cycle on the evidence diff, and carries manager wake-up signals for agent-side continuation.

## Requirements

### Requirement: Collect minimal evidence each poll
The agent SHALL collect per-poll evidence through a field-selected query that returns only: issue numbers, label names, comment ids with author logins and timestamps on both issues and pull requests, pull request number/state/merged/reviewDecision/head branch name and head sha, and issue-branch refs with their shas; plus local branch shas and latest `agent-status:` tags read from git. Evidence collection SHALL NOT fetch comment bodies or issue bodies.

#### Scenario: Idle poll fetches ids and shas only
- **WHEN** a poll collects evidence
- **THEN** the collected data contains identifiers, authors, timestamps, labels, states, review decisions, and shas — no comment or issue body text

#### Scenario: Evidence carries stable identifiers
- **GIVEN** an issue has comments, a pull request with reviews, and a branch with checkpoint commits
- **WHEN** evidence is collected
- **THEN** each comment is represented by its GitHub comment id, author login, and timestamp, each pull request by its state, merged flag, review decision, and head sha, and each branch by its local and remote sha plus latest `agent-status:` tag

### Requirement: Persist a diffable evidence file
The agent SHALL persist collected evidence to an evidence file in the session directory, owned and rewritten by the system each poll with observed evidence only. The evidence file SHALL contain identifiers, states, and shas, never body text, and SHALL be separate from the manager-owned memory file. A missing or corrupted evidence file SHALL be treated as bootstrap state.

#### Scenario: Evidence survives restarts
- **GIVEN** an evidence file exists from a previous run
- **WHEN** the agent process restarts and polls
- **THEN** the previous evidence is available for diffing against the fresh collection

#### Scenario: Missing evidence triggers a full cycle
- **GIVEN** no evidence file exists (first run or deleted)
- **WHEN** the agent polls
- **THEN** a manager cycle runs so state can be reconstructed from scratch

### Requirement: Gate manager cycles on the evidence diff
The agent SHALL run a manager cycle only when the evidence diff shows new input: a new maintainer comment on an issue or PR, a review decision change, a PR state or merged change, a tracked PR replacement, an in-scope issue added or removed, or manager signals. Otherwise it SHALL skip the cycle, log one line, and make no LLM calls. Agent-produced changes SHALL NOT fire the gate.

#### Scenario: Idle poll skips the manager
- **GIVEN** no maintainer comments, review decision changes, pull request state changes, PR replacements, issue additions or removals, or signals since the previous poll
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

#### Scenario: PR replacement fires the manager
- **GIVEN** the pull request tracked for an issue was closed and a different pull request now tracks the same issue branch, with otherwise identical state
- **WHEN** the agent polls
- **THEN** a manager cycle runs

#### Scenario: Agent-produced changes do not fire the gate
- **GIVEN** a worker pushed commits and the agent posted its own comment since the previous poll, with no maintainer activity, review changes, or PR state changes
- **WHEN** the agent polls
- **THEN** no manager session starts, since agent comment ids, branch and PR head shas, and `agent-status:` advancement are agent-produced outputs

### Requirement: Manager wake-up signals
The manager SHALL be able to write wake-up signals into the evidence file for agent-side continuation (a failed worker, pending work it still owes, an apply intent awaiting a proposal). The system SHALL consume signals by rewriting the evidence file with observed evidence before each manager cycle, so a signal fires exactly one follow-up manager cycle even when GitHub itself is unchanged. The manager snapshot SHALL include the fresh evidence and any signals from the previous evidence file.

#### Scenario: Failure signal fires a follow-up cycle
- **GIVEN** the manager recorded a worker failure as a signal in the evidence file
- **WHEN** the next poll runs with no GitHub changes
- **THEN** a manager cycle runs, the snapshot shows the signal, and the evidence file is rewritten without it

#### Scenario: Resolved signal stops firing
- **GIVEN** a signal fired a follow-up cycle and the manager resolved the work without writing a new signal
- **WHEN** the next poll runs with no GitHub changes
- **THEN** no manager session starts
