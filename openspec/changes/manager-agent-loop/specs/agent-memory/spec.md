# Spec Delta

## Purpose

Records the processing state of every open agent-labeled issue in a single shared memory file, so the manager agent can make idempotent, resume-safe decisions about what work is needed.

## ADDED Requirements

### Requirement: Memory file tracks all open issues
The system SHALL maintain a single global memory file with one entry per open issue carrying an agent label. Each entry SHALL record the workflow phase, the last processed maintainer comment, pending work, and the last error.

#### Scenario: Entry created for new issue
- **WHEN** the manager encounters an open issue with an agent label that has no memory entry
- **THEN** a new entry is created for that issue

#### Scenario: Entry updated after work
- **WHEN** delegated work for an issue completes
- **THEN** the issue's entry reflects the new phase and the comments it processed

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
If the memory file is missing or corrupted, the system SHALL reconstruct issue entries from GitHub issue state and branch `agent-status:` commit tags before making workflow decisions.

#### Scenario: Reconstruct after deletion
- **GIVEN** the memory file has been deleted
- **WHEN** the manager runs its next cycle
- **THEN** it rebuilds entries from open issues and branch state before deciding actions
