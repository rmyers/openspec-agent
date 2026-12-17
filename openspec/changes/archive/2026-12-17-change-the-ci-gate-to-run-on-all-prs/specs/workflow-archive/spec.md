# Spec Delta

## MODIFIED Requirements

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
