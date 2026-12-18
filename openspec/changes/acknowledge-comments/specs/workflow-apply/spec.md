# Spec Delta

## MODIFIED Requirements

### Requirement: Watch for maintainer feedback during review
The agent SHALL monitor pull request comments and reviews from maintainers and rerun the apply workflow only when unprocessed maintainer input requests changes (a `CHANGES_REQUESTED` review or a PR comment). An approval by a maintainer hands off to the archive stage. Each processed piece of review feedback SHALL be acknowledged with a `:eyes:` reaction on that comment or review, and the response SHALL answer the feedback directly, stating the reason for any decline.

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

#### Scenario: CI failure revises implementation
- **GIVEN** a PR is ready for review and its CI checks fail
- **WHEN** the agent polls
- **THEN** the agent delegates implementation fixes on the same branch and PR

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer input
- **THEN** the agent does not rerun the apply workflow

#### Scenario: Non-maintainer PR comment ignored
- **GIVEN** a PR is in review state
- **WHEN** a non-maintainer comments on the PR
- **THEN** the agent ignores the comment

#### Scenario: Review comment acknowledged on pickup
- **GIVEN** a maintainer left an unprocessed inline review comment on the PR for issue 42
- **WHEN** the agent picks it up for implementation revision
- **THEN** that comment carries the agent's `:eyes:` reaction and memory records it

#### Scenario: Response answers the review point directly
- **GIVEN** a maintainer review comment asked for a change on the PR for issue 42
- **WHEN** the agent posts its response after revising
- **THEN** the response names the review point it answers and what changed

#### Scenario: Declined review request explained
- **GIVEN** a maintainer review comment requests a change the agent will not make
- **WHEN** the agent responds on the PR
- **THEN** the response states exactly why the request is declined and what it did instead
