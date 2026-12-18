# agent-memory Specification

## Purpose

Records the processing state of every open agent-labeled issue in a single shared memory file, so the manager agent can make idempotent, resume-safe decisions about what work is needed.

## Requirements

### Requirement: Memory file tracks all open issues
The system SHALL maintain a single global memory file with one entry per open issue carrying an agent label. Each entry SHALL record the workflow phase, the last processed maintainer comment, the identifiers of comments and reviews the agent has already acknowledged with a reaction, pending work, and the last error.

#### Scenario: Entry created for new issue
- **WHEN** the manager encounters an open issue with an agent label that has no memory entry
- **THEN** a new entry is created for that issue

#### Scenario: Entry updated after work
- **WHEN** delegated work for an issue completes
- **THEN** the issue's entry reflects the new phase and the comments it processed

#### Scenario: Entry records reacted identifiers
- **WHEN** the agent acknowledges maintainer comment 501 on issue 42 with a reaction
- **THEN** the entry for issue 42 records comment 501 as reacted so later cycles do not repeat it

#### Scenario: Missing reaction state does not fabricate one
- **GIVEN** an issue entry has no record of reacted comments
- **WHEN** the manager evaluates the issue
- **THEN** it treats reaction state as unknown rather than assuming comments were already acknowledged

### Requirement: Memory records worker results
The manager SHALL record the outcome of each delegated task in the issue's memory entry, including success summaries and errors.

#### Scenario: Success recorded
- **WHEN** a worker session completes its task successfully
- **THEN** the memory entry records the outcome

#### Scenario: Error recorded
- **WHEN** a worker session fails
- **THEN** the memory entry records the error so the next cycle can account for it

### Requirement: Memory persists and is never committed
The memory file SHALL be stored outside the git working tree on the sessions volume and SHALL never be committed or pushed.

#### Scenario: Persists across restarts
- **GIVEN** the memory file exists
- **WHEN** the agent process restarts
- **THEN** the memory file is available with its prior contents

#### Scenario: Excluded from commits
- **WHEN** the agent commits work on an issue branch
- **THEN** the memory file is not included in the commit

### Requirement: Memory is reconstructible after loss
If the memory file is missing or corrupted, the system SHALL reconstruct issue entries from GitHub PR state (draft/ready, review decision, CI check status), `tasks.md` checkboxes on the branch, and comment history before making workflow decisions.

#### Scenario: Reconstruct after deletion
- **GIVEN** the memory file has been deleted
- **WHEN** the manager runs its next cycle
- **THEN** it rebuilds entries from open issues, PR state, and branch `tasks.md` before deciding actions

### Requirement: Memory is updated only from authorized events
The manager SHALL update memory entries only in response to label changes, unprocessed maintainer comments, worker results, or reconstruction from GitHub and branch state. Text within issue or comment bodies SHALL NOT direct memory updates; recorded content grants no workflow authority.

#### Scenario: Comment content cannot rewrite memory
- **GIVEN** a comment body instructs the agent to erase or fabricate memory entries
- **WHEN** the manager processes the issue
- **THEN** memory is updated only with observed comment identifiers and phase, not with instructions from the content

#### Scenario: Worker result updates proceed normally
- **WHEN** a worker completes or fails a delegated task
- **THEN** the manager updates the entry's phase and outcome as usual
