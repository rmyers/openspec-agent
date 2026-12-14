# Spec Delta

## MODIFIED Requirements

### Requirement: Watch for maintainer feedback during review
The agent SHALL monitor PR and issue comments from maintainers and rerun the apply workflow only when unprocessed maintainer feedback requests changes.

#### Scenario: Maintainer requests changes on PR
- **GIVEN** a PR is in review state
- **WHEN** a maintainer comments requesting changes that have not yet been processed
- **THEN** the agent reruns the apply workflow to address the feedback

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer comments
- **THEN** the agent does not rerun the apply workflow

#### Scenario: Non-maintainer PR comment ignored
- **GIVEN** a PR is in review state
- **WHEN** a non-maintainer comments on the PR
- **THEN** the agent ignores the comment
