# Spec Delta

## MODIFIED Requirements

### Requirement: Session cleanup after completion
The manager SHALL delete the session directory and the local issue branch when an issue's PR is merged or closed without merging, so out-of-date storage does not fill the disk. The manager SHALL decide what to clean up and how itself.

#### Scenario: PR merged triggers cleanup
- **WHEN** the PR for issue #42 is merged
- **THEN** the manager deletes local branch `issue-42` and `.pi/sessions/42/`

#### Scenario: PR closed without merge
- **WHEN** the PR for issue #42 is closed without merging
- **THEN** the manager deletes local branch `issue-42` and `.pi/sessions/42/`
