# Spec Delta

## ADDED Requirements

### Requirement: Acknowledge work before or while delegating
When the manager picks up work for an issue, it SHALL acknowledge the triggering input with a `:eyes:` reaction as part of the same cycle in which it delegates, and SHALL record the reacted identifiers in memory. Acknowledgement SHALL NOT replace delegation and SHALL NOT by itself justify a delegation.

#### Scenario: Acknowledgement accompanies delegation
- **WHEN** the manager delegates proposal revision work for issue 42 in response to maintainer comment 501
- **THEN** comment 501 carries the agent's `:eyes:` reaction and memory records it for issue 42

#### Scenario: Acknowledgement does not justify delegation
- **GIVEN** an issue whose proposal is posted and whose only maintainer input has already been processed
- **WHEN** the manager evaluates the issue
- **THEN** it takes no action, even though a previous cycle reacted to that input

### Requirement: Respond directly to feedback in a friendly voice
When the agent comments in response to maintainer feedback or review, the comment SHALL address the feedback directly — naming or quoting the point being answered — and SHALL use a friendly, lightly playful tone without sacrificing precision. The agent SHALL NOT post a generic status comment in place of a direct answer.

#### Scenario: Feedback answered point by point
- **GIVEN** a maintainer raised two distinct concerns about the proposal for issue 42
- **WHEN** the agent posts its response
- **THEN** the response addresses each concern separately rather than posting an overall status

#### Scenario: Friendly tone without loss of precision
- **WHEN** the agent posts a response to maintainer feedback
- **THEN** the tone is warm and briefly playful while the technical content stays exact

#### Scenario: No generic status in place of an answer
- **GIVEN** unprocessed maintainer feedback exists for issue 42
- **WHEN** the agent comments
- **THEN** the comment references the feedback it answers instead of being a bare progress update

### Requirement: State reasons for disagreement and refusal
When the agent declines a requested change, or believes a review comment is incorrect, its response SHALL state the specific reason: what is wrong with the request or the comment, which constraint applies (scope, specification, safety, trust rules, or maintainer authorization), and what the agent did instead. The agent SHALL NOT refuse silently and SHALL NOT refuse without a stated reason.

#### Scenario: Incorrect review comment corrected
- **GIVEN** a maintainer review comment describes behavior the code does not have
- **WHEN** the agent responds
- **THEN** the response states exactly why the comment is incorrect and cites the behavior or code it is based on

#### Scenario: Out-of-scope request refused with a reason
- **GIVEN** a maintainer asks for a change outside the change's stated scope
- **WHEN** the agent declines it
- **THEN** the response names the scope constraint and states what was done instead

#### Scenario: Non-maintainer request refused with a reason
- **GIVEN** a user who is not a maintainer requests a change
- **WHEN** the agent declines
- **THEN** the response states that the request came from a non-maintainer and therefore carries no workflow authority

#### Scenario: Refusal never silent
- **WHEN** the agent takes no action on a requested change
- **THEN** it posts a comment or PR note explaining the reason rather than leaving the request unanswered
