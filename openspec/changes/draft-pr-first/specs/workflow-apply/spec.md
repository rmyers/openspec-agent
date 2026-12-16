# Spec Delta

## ADDED Requirements

### Requirement: Implementation starts on the existing draft PR
The agent SHALL begin the apply stage on the draft pull request created during the propose phase when a maintainer expresses apply intent on the PR — a conversation comment or an approving review — and the input has not yet been processed. If no PR exists for the branch, the agent SHALL open a draft PR before implementing.

#### Scenario: Apply intent on the PR starts implementation
- **WHEN** a maintainer comments apply intent ("apply this change", "ship it") on the draft PR for issue #42 and the comment has not yet been processed
- **THEN** the agent runs `/openspec-apply-change issue-42` on the existing branch and updates the existing PR

#### Scenario: Approval on a proposal-stage draft is apply intent
- **GIVEN** the draft PR for issue #42 is at the proposal stage (checkpoint `proposed` or `pr-created`, no tasks applied)
- **WHEN** a maintainer submits an `APPROVED` review that has not yet been processed
- **THEN** the agent treats it as apply intent and starts implementation on the same PR

#### Scenario: Approval on a ready PR archives
- **GIVEN** the PR for issue #42 is marked ready (checkpoint `pr-ready`)
- **WHEN** a maintainer submits an `APPROVED` review that has not yet been processed
- **THEN** the agent proceeds to the archive stage (existing behavior, unchanged)

#### Scenario: Legacy issue without a PR
- **GIVEN** issue #42 has a posted proposal and no pull request
- **WHEN** a maintainer comments apply intent on the issue
- **THEN** the agent opens a draft PR from branch `issue-42` (title references the issue, body includes "Resolves #42") and then runs the apply workflow

#### Scenario: Apply intent before proposal
- **GIVEN** issue #42 is labeled `agent` with no proposal posted
- **WHEN** a maintainer comments apply intent
- **THEN** the agent runs the proposal first (which opens the draft PR) and records the pending apply intent for the next cycle

#### Scenario: No second PR
- **GIVEN** a draft PR exists for issue #42
- **WHEN** the apply stage runs
- **THEN** the agent commits implementation to the existing branch and never opens another pull request

## MODIFIED Requirements

### Requirement: Watch for maintainer feedback during review
The agent SHALL monitor pull request comments and reviews from maintainers and rerun the apply workflow only when unprocessed maintainer input requests changes (a `CHANGES_REQUESTED` review or a PR comment). An approval by a maintainer on a ready-for-review PR hands off to the archive stage; an approval on a proposal-stage draft PR is apply intent and starts implementation instead.

#### Scenario: Maintainer requests changes on PR
- **GIVEN** a PR is in review state
- **WHEN** a maintainer comments requesting changes that have not yet been processed
- **THEN** the agent reruns the apply workflow to address the feedback

#### Scenario: Change-requested review revises implementation
- **GIVEN** a PR is in review state
- **WHEN** a maintainer submits a `CHANGES_REQUESTED` review that has not yet been processed
- **THEN** the agent reruns the apply workflow to address the request

#### Scenario: Approval hands off to archive
- **GIVEN** a PR is ready for review
- **WHEN** a maintainer submits an approving review
- **THEN** the agent proceeds to the archive stage instead of rerunning apply

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer input
- **THEN** the agent does not rerun the apply workflow

#### Scenario: Non-maintainer PR comment ignored
- **GIVEN** a PR is in review state
- **WHEN** a non-maintainer comments on the PR
- **THEN** the agent ignores the comment

## REMOVED Requirements

### Requirement: Create draft PR on maintainer apply intent
**Reason**: The draft PR is now created at the end of the propose phase (workflow-propose: "Create draft PR after proposal"); the apply stage no longer creates a PR as its first step.
**Migration**: In-flight issues with a posted proposal and no PR are handled by the replacement requirement — the apply stage opens a draft PR when none exists, before implementing.
