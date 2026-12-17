# Spec Delta

## REMOVED Requirements

### Requirement: Commit state with agent-status tag
**Reason**: Workflow state is derived from GitHub PR state (draft/ready, review decision, CI check status, merged flag), `tasks.md` checkboxes, and manager memory. Checkpoint commits duplicate information GitHub already tracks authoritatively and add diff noise to every branch.
**Migration**: No external consumer reads the tags; resume logic moves to PR state + `tasks.md` (see the replacement requirements).

### Requirement: Read state from latest commit
**Reason**: With checkpoint commits removed there is no tag to read; resume state comes from PR state, `tasks.md`, and memory.
**Migration**: The replacement requirement "Resume from PR state and memory" covers restart recovery.

### Requirement: State consistency with issue labels
**Reason**: Legacy `agent:*` labels never decide the phase (manager-loop already requires it), and with tags gone there is no git state to cross-check against labels.
**Migration**: Labels remain the opt-in mechanism only.

## REMOVED Requirements

### Requirement: Push branch at each state change
**Reason**: State commits no longer exist; the requirement is reshaped around work commits (proposal artifacts, completed tasks, archive artifacts).
**Migration**: The replacement requirement "Push branch after work commits" below covers the behavior.

## ADDED Requirements

### Requirement: Push branch after work commits
The agent SHALL push the branch to origin after each work commit — proposal artifacts, each completed task, sync/archive artifacts — so workflow state is recoverable from the remote at any time.

#### Scenario: Branch pushed after work commit
- **WHEN** the agent commits proposal artifacts, a completed task, or archive artifacts
- **THEN** the agent pushes the branch to origin immediately after

#### Scenario: Resume from remote after local loss
- **GIVEN** local branch `issue-42` is lost but the remote branch exists
- **WHEN** the agent restarts and processes issue #42
- **THEN** the agent fetches the remote branch and reads `tasks.md` and PR state to recover its position

### Requirement: Derive workflow state from PR state
The agent SHALL derive each issue's workflow state from GitHub PR state — draft vs ready, review decision, CI check status, and merged flag — combined with `tasks.md` checkbox state on the branch and the manager's memory entry. The agent SHALL NOT create `agent-status:` checkpoint commits.

#### Scenario: Draft PR awaits apply intent
- **GIVEN** a draft PR exists for issue #42 with proposal artifacts pushed and no unprocessed maintainer approval or comment
- **WHEN** the manager evaluates issue #42
- **THEN** the state is proposal stage awaiting the maintainer, and no work is delegated

#### Scenario: Approval moves a draft PR into apply
- **GIVEN** a maintainer submits an `APPROVED` review on the draft PR for issue #42
- **WHEN** the manager evaluates issue #42
- **THEN** it delegates the apply stage on the same branch; implementation pushes clear the approval because the repository requires review after changes

#### Scenario: Completed tasks move the PR to ready
- **GIVEN** every task in `tasks.md` on branch `issue-42` is checked and pushed
- **WHEN** the manager evaluates issue #42
- **THEN** it marks the PR ready for review without a checkpoint commit, and CI runs on the PR

#### Scenario: Archive artifacts mark awaiting-merge state
- **GIVEN** sync and archive commits are pushed to branch `issue-42` and the approval was cleared by the push
- **WHEN** the manager evaluates issue #42
- **THEN** the state is archived awaiting human merge, and the agent takes no action until new maintainer input arrives

### Requirement: Resume from PR state and memory
The agent SHALL reconstruct its resume position from PR state, `tasks.md` checkboxes on the branch, and the memory file after a restart or memory loss, without reading `agent-status:` tags.

#### Scenario: Resume apply from tasks.md
- **GIVEN** the memory file is lost and branch `issue-42` has tasks 1–5 checked with the PR in draft
- **WHEN** the manager runs its next cycle
- **THEN** it resumes apply at task 6 without redoing completed tasks

#### Scenario: Reconstruct phase from PR state
- **GIVEN** the memory file is lost and the PR for issue #42 is ready for review with a green CI status
- **WHEN** the manager runs its next cycle
- **THEN** it reconstructs the review-stage entry from PR state and comment history before deciding actions
