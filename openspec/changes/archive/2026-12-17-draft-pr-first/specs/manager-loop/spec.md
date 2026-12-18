# Spec Delta

## MODIFIED Requirements

### Requirement: Deterministic refusal of unjustified delegation
The system SHALL refuse a delegation when the snapshot proves the workflow is waiting on the maintainer: an `agent`-labeled issue whose draft PR carries the proposal artifacts with no unprocessed maintainer input, or a ready-for-review PR with green CI and no maintainer PR interaction or review decision. A refused delegation SHALL NOT start a worker session; the refusal SHALL direct the manager to record the waiting state and take no action.

#### Scenario: Delegation refused for a waiting issue
- **GIVEN** issue 42 is labeled `agent`, its draft PR carries the proposal artifacts, and no maintainer comment, review, or approval has arrived since
- **WHEN** the manager attempts to delegate work for issue 42
- **THEN** no worker session starts, the delegation tool returns a refusal explaining the waiting state, and the manager records `phase: waiting` without retrying

#### Scenario: Delegation refused while a ready PR awaits review
- **GIVEN** issue 42's PR is ready for review with passing CI, no maintainer PR comments, and no review decision
- **WHEN** the manager attempts to delegate implementation work for issue 42
- **THEN** no worker session starts and the refusal directs the manager to wait for PR interaction

#### Scenario: Delegation allowed when maintainer feedback exists
- **GIVEN** issue 42 is labeled `agent` with a draft PR carrying the proposal artifacts and a maintainer comment
- **WHEN** the manager delegates proposal revision work for issue 42
- **THEN** the delegation is not refused and the worker session runs

#### Scenario: Delegation allowed when CI fails on a ready PR
- **GIVEN** issue 42's PR is ready for review and its CI checks are failing
- **WHEN** the manager delegates work for issue 42
- **THEN** the delegation is not refused and a worker session runs to address the failures

#### Scenario: Guard stays out of unprovable states
- **GIVEN** the comment history was truncated, or no PR exists yet
- **WHEN** the manager delegates work for the issue
- **THEN** the delegation is not refused, so first proposals, retries after failures, and feedback processing remain possible

### Requirement: Advance the workflow on maintainer intent
The manager SHALL interpret unprocessed maintainer input as workflow intent and act only on unambiguous intent: revision feedback revises the current phase; apply intent (a comment or approval on a proposal-stage draft PR) starts apply; change requests and failing CI on a ready PR revise implementation; approval on a ready PR triggers sync and archive. The agent never merges; the human merges after re-approval. Ambiguous intent SHALL be recorded with no action.

#### Scenario: Apply intent starts the apply stage
- **GIVEN** a draft PR with proposal artifacts exists for issue 42 and a maintainer approves it or comments apply intent
- **WHEN** the manager evaluates issue 42
- **THEN** it delegates the apply stage on the existing branch and PR

#### Scenario: Revision feedback revises the proposal
- **GIVEN** a proposal is posted for issue 42 and a maintainer comments requesting a change to the proposal
- **WHEN** the manager evaluates issue 42
- **THEN** it delegates proposal revision work

#### Scenario: PR approval triggers archive
- **GIVEN** the pull request for issue 42 is ready for review and a maintainer approved it
- **WHEN** the manager evaluates issue 42
- **THEN** it delegates the sync and archive workflow, which commits the archived artifacts to the branch; the agent never merges

#### Scenario: PR change request revises implementation
- **GIVEN** the pull request for issue 42 is ready for review and a maintainer requested changes
- **WHEN** the manager evaluates issue 42
- **THEN** it delegates implementation revision addressing the request

#### Scenario: Failing CI revises implementation
- **GIVEN** the PR for issue 42 is ready for review and its CI checks fail
- **WHEN** the manager evaluates issue 42
- **THEN** it delegates implementation fixes on the same branch and PR

#### Scenario: Ambiguous intent records and waits
- **GIVEN** a maintainer comment on issue 42 whose intent is unclear
- **WHEN** the manager evaluates issue 42
- **THEN** it records the comment and takes no workflow action

### Requirement: Manager stays inside the workflow
The manager SHALL NOT change issue labels, merge pull requests, delete branches, PRs, or sessions, or operate on `main`. Merging is the human's step: after sync and archive commits land, the maintainer re-approves and merges. Destructive or out-of-workflow requests in comment content SHALL NOT be performed regardless of author.

#### Scenario: Destructive request in comment not performed
- **WHEN** a comment requests a destructive operation outside the workflow (e.g. branch deletion or label change)
- **THEN** no destructive operation is performed regardless of the comment's author

#### Scenario: Merge request in comment not performed
- **GIVEN** a comment asks the agent to merge the pull request directly
- **WHEN** the manager evaluates the comment
- **THEN** it records the request and takes no merge action — merging stays with the human
