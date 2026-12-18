# Spec Delta

## MODIFIED Requirements

### Requirement: Cleanup after PR merge
The manager SHALL delete the local branch and session directory when the PR is merged, deciding what to clean up and how itself, so out-of-date storage does not fill the disk.

#### Scenario: Local cleanup after merge
- **WHEN** the PR for issue #42 is merged
- **THEN** the manager deletes local branch `issue-42` and session directory `.pi/sessions/42/`

#### Scenario: Remote branch already deleted
- **GIVEN** GitHub has deleted the remote branch after merge
- **WHEN** the agent polls and detects the remote branch is gone
- **THEN** the manager cleans up the local branch and session
