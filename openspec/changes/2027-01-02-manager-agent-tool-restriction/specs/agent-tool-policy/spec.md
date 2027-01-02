# Spec Delta

## ADDED Requirements

### Requirement: Manager session runs without a general-purpose shell
The manager session SHALL be created with an explicit tool allowlist that
does not include the general-purpose shell (bash) tool. Every operation the
manager performs SHALL go through a defined tool; arbitrary shell commands
SHALL NOT be available to the manager.

#### Scenario: Shell tool unavailable to the manager
- **WHEN** the manager session is created for a poll cycle
- **THEN** no general-purpose shell tool is registered, and the manager can
  only invoke its defined tools

#### Scenario: Defined tools remain available
- **WHEN** the manager session runs a cycle
- **THEN** the delegation, file-read, memory, signal, GitHub, approval,
  branch-lifecycle, and session-lifecycle tools are available

### Requirement: Manager toolset is well-defined and documented
The manager SHALL have exactly the following tools and no others, each
documented with its purpose: `delegate_to_worker`, `read_file`,
`write_memory`, `record_signal`, `github`, `record_approval`,
`manage_branch`, and `delete_session`.

#### Scenario: Toolset covers the manager's operations
- **WHEN** the manager's toolset is enumerated
- **THEN** it consists of delegation (`delegate_to_worker`), file reads
  (`read_file`), memory updates (`write_memory`), wake-up signals
  (`record_signal`), typed GitHub operations (`github`), approval recording
  (`record_approval`), branch lifecycle (`manage_branch`), and session
  deletion (`delete_session`)

#### Scenario: Delegation uses the delegation tool
- **WHEN** the manager delegates work for issue 42
- **THEN** it invokes `delegate_to_worker` and receives the worker's result

#### Scenario: Post-merge cleanup uses lifecycle tools
- **GIVEN** the PR for issue #42 was merged
- **WHEN** the manager cleans up issue #42
- **THEN** it deletes the issue's branch via `manage_branch` and its session
  directory via `delete_session`, not through shell commands

### Requirement: Manager GitHub operations route through the proxy with attribution
Every GitHub operation the manager performs SHALL go through the typed
`github` tool, which routes requests through the proxy and tags each request
with the issue's attribution header. The manager SHALL NOT have raw `gh`
access.

#### Scenario: Comment carries issue attribution
- **WHEN** the manager posts a comment on issue 42 through the `github` tool
- **THEN** the request goes through the proxy and carries the issue's
  attribution header

#### Scenario: Raw gh access unavailable
- **WHEN** the manager needs GitHub state beyond the snapshot
- **THEN** it uses the `github` tool's typed operations, because no raw `gh`
  or shell access exists

### Requirement: Worker performs workflow actions directly with broad tooling
The worker session SHALL retain full tooling (shell, git, gh) and SHALL
perform its git and GitHub workflow actions — committing, pushing the issue
branch, posting comments, updating the pull request — directly, rather than
returning work for the manager to perform.

#### Scenario: Worker commits and pushes on its own
- **WHEN** a worker completes a task that changes repository files
- **THEN** it commits and pushes the issue branch itself without delegating
  the push back to the manager

#### Scenario: Worker updates the pull request directly
- **WHEN** a worker pushes a commit to the issue branch
- **THEN** it updates the pull request description through the proxy itself

### Requirement: Worker restrictions are an explicit forbidden list
The worker rules SHALL enumerate only the security-critical prohibited
operations explicitly — never check out, commit to, merge, rebase onto, or
push `main`; never force-push `main`; never write repository files through
the GitHub API — and SHALL explicitly permit committing and pushing the
issue branch, including force-push of the issue's own branch, and proxy `gh`
workflow calls. The proxy and repository branch protection remain the
enforcement boundary.

#### Scenario: Force-pushing the issue's own branch is permitted
- **GIVEN** a worker needs to rebase its issue branch
- **WHEN** it force-pushes `issue-<number>`
- **THEN** the push is permitted

#### Scenario: Touching main is explicitly forbidden
- **WHEN** a worker considers any operation on `main`
- **THEN** the rules forbid it explicitly, and the proxy and branch
  protection refuse it at the environment level

#### Scenario: GitHub API file writes remain forbidden
- **WHEN** a worker needs to change repository files
- **THEN** it uses local git, because writing files through the GitHub API is
  explicitly forbidden
