# Spec Delta

## MODIFIED Requirements

### Requirement: Post-merge cleanup executed by the manager
The manager SHALL compare `lastEvidence` against `currentEvidence` to decide
every action, including which issues' workflows have ended and need
post-merge cleanup. For each such issue the manager SHALL delete the leftover
local branch and session directory itself, through its `manage_branch` and
`delete_session` lifecycle tools rather than shell commands. The TypeScript
side SHALL NOT delete branches or sessions directly.

#### Scenario: Merged PR triggers manager cleanup
- **WHEN** the evidence comparison shows the PR for issue #42 was merged — the issue may have dropped out of the open-issue scope, which the `mergedBranches` records cover
- **THEN** the manager decides issue #42 needs cleanup and deletes its local branch and session directory via its lifecycle tools
