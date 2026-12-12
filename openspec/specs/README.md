# OpenSpec Specifications Index

This index provides an overview of all system specifications for the OpenSpec Agent.

## Capabilities

### [deployment](/openspec/specs/deployment/spec.md)
Docker Compose setup that isolates the agent and proxy services from the host machine, providing secure credential injection and network isolation.

**Requirements:** 6
- Docker Compose orchestrates agent and proxy
- Agent container has no direct credential access
- Proxy container holds all credentials
- Network isolation between containers
- Persistent session storage
- Configurable via environment variables

### [issue-polling](/openspec/specs/issue-polling/spec.md)
Polling mechanism that discovers GitHub issues with agent labels and filters by maintainer authorization.

**Requirements:** 4
- Poll for issues with agent labels
- Filter issues by maintainer authorization
- Process issues in chronological order
- Handle rate limiting gracefully

### [pi-session-management](/openspec/specs/pi-session-management/spec.md)
Management of Pi.dev SDK sessions per issue with persistence and cleanup.

**Requirements:** 5
- Create isolated session per issue
- Persist session state across restarts
- Delete sessions on PR merge or close
- Store sessions in .pi/sessions/ directory
- Never commit session files to git

### [proxy-auth](/openspec/specs/proxy-auth/spec.md)
Proxy service that injects credentials into external requests and logs all traffic.

**Requirements:** 6
- Inject LLM API tokens for /v1/* requests
- Inject GitHub token for all other requests
- Log all requests with custom user agent
- Mask credentials in logs
- Support configurable API endpoints
- Provide health check endpoint

### [state-tracking](/openspec/specs/state-tracking/spec.md)
Workflow state tracking via git commit messages for resume safety.

**Requirements:** 4
- Track state via agent-status: commit tags
- Parse state from commit messages
- Resume from last known state
- Handle states without task numbers

### [workflow-apply](/openspec/specs/workflow-apply/spec.md)
Implementation workflow with per-task commits and PR management.

**Requirements:** 6
- Create draft PR from issue branch
- Implement changes with per-task commits
- Mark PR ready when all tasks complete
- Handle maintainer feedback during review
- Track applied tasks in commit messages
- Support resume from any task state

### [workflow-archive](/openspec/specs/workflow-archive/spec.md)
Spec archiving and PR merge workflow with CI verification.

**Requirements:** 4
- Merge PR and archive spec
- Verify spec archived before merge
- Clean up branch and session
- Prevent out-of-order merges

### [workflow-propose](/openspec/specs/workflow-propose/spec.md)
Proposal creation and maintainer feedback loop.

**Requirements:** 6
- Create proposal from issue
- Comment proposal on issue
- Handle maintainer feedback
- Rerun proposal on feedback
- Track proposed state
- Support resume from proposed state

## Usage

Each spec file contains:
- **Purpose**: What the capability does
- **Requirements**: System behaviors using SHALL statements
- **Scenarios**: WHEN/THEN test cases for each requirement

View a specific spec:
```bash
openspec show deployment --type spec
```

List all specs:
```bash
openspec list --specs
```
