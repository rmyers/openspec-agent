# workflow-archive Specification

## Purpose

Handles the archive workflow: running the archive command via Pi SDK to merge the PR and archive the spec, with CI verification that the spec is archived before merge.

## Requirements

### Requirement: Run archive workflow via Pi SDK
The agent SHALL use Pi SDK to run `/openspec-archive-change issue-<number>` when a maintainer approves the issue's pull request. Approval by a non-maintainer SHALL NOT trigger archive.

#### Scenario: Archive workflow merges PR
- **WHEN** a maintainer approves the pull request for issue #42
- **THEN** the agent runs the archive prompt which merges the PR

#### Scenario: Non-maintainer approval does not trigger archive
- **GIVEN** a user not in the maintainer list approves the pull request for issue #42
- **WHEN** the agent evaluates the PR
- **THEN** no archive workflow runs and the approval is recorded as a note

#### Scenario: Archive workflow archives spec
- **WHEN** the archive prompt completes
- **THEN** the OpenSpec change is moved to the archive directory

### Requirement: CI check verifies spec archived before merge
The agent SHALL add a CI check that fails the PR if the spec is not archived before merge.

#### Scenario: CI blocks merge when spec not archived
- **GIVEN** a PR approved for archive exists but the spec is not yet archived
- **WHEN** CI runs on the PR
- **THEN** the CI check fails with a message that the spec must be archived first

#### Scenario: CI passes when spec is archived
- **GIVEN** a PR approved for archive exists and the spec is archived
- **WHEN** CI runs on the PR
- **THEN** the CI check passes and the PR can be merged

### Requirement: Commit state after archive
The agent SHALL commit the archive state with an `agent-status:` tag.

#### Scenario: State committed after archive
- **WHEN** the archive workflow completes
- **THEN** the agent commits with message including `agent-status: archived`

### Requirement: Cleanup after PR merge
The agent SHALL delete the local branch and session directory when the PR is merged.

#### Scenario: Local cleanup after merge
- **WHEN** the PR for issue #42 is merged
- **THEN** the agent deletes local branch `issue-42` and session directory `.pi/sessions/42/`

#### Scenario: Remote branch already deleted
- **GIVEN** GitHub has deleted the remote branch after merge
- **WHEN** the agent polls and detects the remote branch is gone
- **THEN** the agent cleans up the local branch and session
