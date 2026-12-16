# Spec Delta

## REMOVED Requirements

### Requirement: Run archive workflow via Pi SDK
**Reason**: Archive no longer merges the PR. The trigger is now an unprocessed `APPROVED` review on the ready-for-review PR, and the action is sync + archive commits on the issue branch; merging is the human's step after re-approval.
**Migration**: The replacement requirement "Run sync and archive workflow on approval" below covers the new behavior.

### Requirement: Commit state after archive
**Reason**: `agent-status:` checkpoint commits are removed; workflow state derives from PR state and branch artifacts.
**Migration**: Archive completion is observable from the branch — the change directory under `openspec/changes/archive/` and the synced specs — plus PR state; no tag is needed.

## ADDED Requirements

### Requirement: Run sync and archive workflow on approval
The agent SHALL use Pi SDK to sync the change's delta specs into the main specs and run `/openspec-archive-change issue-<number>` when a maintainer submits an unprocessed `APPROVED` review on the ready-for-review pull request, committing the artifacts to the issue branch. The agent SHALL NOT merge — the human re-approves and merges after the archive commits land. Non-maintainer approval SHALL NOT trigger archive.

#### Scenario: Approval triggers sync and archive
- **WHEN** a maintainer approves the ready-for-review pull request for issue #42
- **THEN** the agent runs the sync and archive workflow and commits the archived artifacts to branch `issue-42`

#### Scenario: Archive workflow archives spec
- **WHEN** the archive workflow completes
- **THEN** the OpenSpec change is moved to the archive directory

#### Scenario: Archive does not merge
- **GIVEN** the sync and archive commits are pushed for issue #42
- **WHEN** the agent evaluates the PR
- **THEN** the PR remains open and unmerged, awaiting the human's re-approval and merge

#### Scenario: Last-minute changes after archive
- **GIVEN** the archive commits are pushed for issue #42
- **WHEN** a maintainer comments requesting a last-minute change
- **THEN** the agent addresses the request on the same branch and PR

#### Scenario: Non-maintainer approval does not trigger archive
- **GIVEN** a user not in the maintainer list approves the pull request for issue #42
- **WHEN** the agent evaluates the PR
- **THEN** no archive workflow runs and the approval is recorded as a note
