# Spec Delta

## MODIFIED Requirements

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
