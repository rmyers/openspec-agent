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
The agent SHALL run the archive-check CI gate on every pull request targeting `main`, regardless of PR labels. The check fails while any OpenSpec change is active (not archived) in `openspec/changes/`, and its output SHALL include a note that this test will fail until the PR is approved and the change is archived.

#### Scenario: CI blocks merge when spec not archived
- **GIVEN** a PR has an active change in `openspec/changes/` that is not yet archived, regardless of the PR's labels
- **WHEN** CI runs on the PR
- **THEN** the CI check fails with a message that the change must be archived first

#### Scenario: CI passes when spec is archived
- **GIVEN** a pull request and no active changes exist in `openspec/changes/`
- **WHEN** CI runs on the PR
- **THEN** the CI check passes and the PR can be merged

#### Scenario: CI gate runs on every PR
- **WHEN** CI runs on any pull request targeting `main`
- **THEN** the archive check runs regardless of whether the PR carries the `agent:archive` label

#### Scenario: Check output notes expected failure
- **WHEN** the archive check runs on a pull request
- **THEN** the output includes a note that this test will fail until the PR is approved and the change is archived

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
