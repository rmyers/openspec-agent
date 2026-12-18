# agent-reactions Specification

## Purpose

Defines how the agent acknowledges maintainer input with GitHub reactions: marking picked-up work and processed review comments with `:eyes:` reactions, idempotently and without blocking workflow on failures.

## Requirements

### Requirement: Acknowledge picked-up work with a reaction
The agent SHALL add a `:eyes:` reaction to an issue, or to the specific comment that triggered work, at the moment it picks that work up — a first proposal, revision feedback, apply intent, or a pull request change request. The reaction SHALL be posted through the proxy with issue attribution, and SHALL be posted no later than the comment that reports the outcome of the work.

#### Scenario: New issue picked up
- **WHEN** the manager decides to run the proposal for issue 42
- **THEN** issue 42 carries the agent's `:eyes:` reaction

#### Scenario: Feedback comment picked up
- **GIVEN** a maintainer commented on issue 42 with revision feedback
- **WHEN** the manager picks that feedback up and delegates revision work
- **THEN** the triggering comment carries the agent's `:eyes:` reaction

#### Scenario: Reaction precedes the outcome comment
- **GIVEN** work picked up for issue 42 produces a proposal or implementation comment
- **WHEN** the agent posts that comment
- **THEN** the acknowledgement reaction for the picked-up input is already present

#### Scenario: No reaction without pickup
- **GIVEN** an issue the manager evaluates and takes no action on
- **WHEN** the cycle completes
- **THEN** no reaction is added, because no work was picked up

### Requirement: Acknowledge review comments individually
The agent SHALL acknowledge each maintainer pull request comment it processes — conversation comments, inline review comments, and change-requesting reviews — with a `:eyes:` reaction on that comment, so every processed piece of review feedback is individually marked. The agent SHALL NOT react to its own comments or to comments from users who are not maintainers.

#### Scenario: Inline review comment acknowledged
- **GIVEN** a maintainer left an inline review comment on the pull request for issue 42
- **WHEN** the manager picks that comment up for implementation revision
- **THEN** that inline comment carries the agent's `:eyes:` reaction

#### Scenario: Change-requesting review acknowledged
- **GIVEN** a maintainer submitted a `CHANGES_REQUESTED` review on the pull request for issue 42
- **WHEN** the manager picks the review up
- **THEN** the review carries the agent's `:eyes:` reaction

#### Scenario: Agent's own comment not acknowledged
- **GIVEN** the most recent comment on issue 42 was posted by the agent
- **WHEN** the manager evaluates the issue
- **THEN** no reaction is added to it

#### Scenario: Non-maintainer comment not acknowledged
- **GIVEN** a user who is not a maintainer commented on issue 42
- **WHEN** the manager evaluates the comment
- **THEN** no reaction is added and no work is picked up

### Requirement: Reactions are idempotent
The agent SHALL record the identifiers of comments and reviews it has already reacted to in the issue's memory entry, and SHALL NOT post a duplicate reaction for an identifier already recorded or a comment that already carries the agent's reaction. Re-processing the same input after a restart or a re-poll SHALL NOT add another reaction.

#### Scenario: No duplicate reaction on re-poll
- **GIVEN** memory records that the agent reacted to maintainer comment 501 on issue 42
- **WHEN** the manager polls issue 42 again with no newer maintainer input
- **THEN** no reaction is posted

#### Scenario: Reaction survives restart
- **GIVEN** the agent process restarted after reacting to comment 501
- **WHEN** the manager runs its next cycle for issue 42
- **THEN** comment 501 is not reacted to again, because memory records it

#### Scenario: New comment reacted to separately
- **GIVEN** memory records a reaction to comment 501 and a maintainer then posts comment 502
- **WHEN** the manager picks up comment 502
- **THEN** comment 502 carries a new reaction and comment 501 is left as it was

### Requirement: Failed reactions do not block work
When a reaction cannot be posted — a rejected request, a missing token scope, or a transport error — the agent SHALL log the failure and SHALL continue with the workflow action. A failed reaction SHALL NOT be retried in a way that blocks or repeats the delegated work, and SHALL NOT be recorded as a processed comment.

#### Scenario: Reaction failure logged and work continues
- **GIVEN** the reaction request for comment 501 fails
- **WHEN** the manager handles issue 42
- **THEN** the failure is logged, the delegated work still runs, and comment 501 is not marked as reacted