# Tasks

## 1. Project Setup and Dependencies

- [x] 1.1 Remove existing `src/agent.ts` implementation and verify the project builds with `npm run build`
- [x] 1.2 Add `@earendil-works/pi-coding-agent` dependency to package.json and verify `npm install` succeeds
- [x] 1.3 Update `.gitignore` to include `.pi/sessions/` and verify the directory is ignored

## 2. Core Agent Implementation

- [x] 2.1 Create new agent module with Pi SDK integration and verify it compiles with `npm run typecheck`
- [x] 2.2 Implement GitHub issue polling with maintainer filtering and verify the poll function returns correctly filtered issues
- [x] 2.3 Implement branch creation and checkout logic and verify branches are created with correct naming convention
- [x] 2.4 Implement state tracking via git commit messages and verify state can be read from latest commit
- [x] 2.5 Implement resume detection from existing branches and verify agent can resume from various states

## 3. Pi SDK Session Management

- [x] 3.1 Implement Pi session creation per issue and verify sessions are stored in `.pi/sessions/<issue-number>/`
- [x] 3.2 Configure Pi SDK to use proxy endpoint and verify API requests route through proxy
- [x] 3.3 Implement session prompt execution for propose workflow and verify proposal completes successfully
- [x] 3.4 Implement session prompt execution for apply workflow and verify tasks are committed individually
- [x] 3.5 Implement session prompt execution for archive workflow and verify spec is archived

## 4. Workflow Implementation

- [x] 4.1 Implement propose workflow (branch, prompt, comment, push) and verify end-to-end flow works
- [x] 4.2 Implement apply workflow (draft PR, per-task commits, mark ready) and verify PR lifecycle works
- [x] 4.3 Implement archive workflow (merge, archive spec, cleanup) and verify complete cycle works
- [x] 4.4 Implement maintainer feedback watching and verify agent reruns workflows on feedback
- [x] 4.5 Implement PR ready marking with rebase and CI fix and verify PR transitions correctly

## 5. Proxy Service Implementation

- [x] 5.1 Create proxy service that injects LLM API tokens and verify requests are authenticated correctly
- [x] 5.2 Implement GitHub token injection for git operations and verify push/pull work through proxy
- [x] 5.3 Implement SSH key injection and verify SSH-based git operations work
- [x] 5.4 Add proxy configuration via environment variables and verify missing config causes startup failure

## 6. Docker Deployment

- [x] 6.1 Create Dockerfile for agent container and verify image builds successfully
- [x] 6.2 Create Dockerfile for proxy container and verify image builds successfully
- [x] 6.3 Create docker-compose.yml with agent and proxy services and verify `docker-compose up` starts both containers
- [x] 6.4 Configure persistent volume for `.pi/sessions/` and verify sessions survive container restart
- [x] 6.5 Add environment variable configuration and verify agent starts with correct config

## 7. CI Integration

- [x] 7.1 Add CI check that verifies spec is archived before merge and verify check fails when spec not archived
- [x] 7.2 Add CI check that passes when spec is archived and verify check succeeds
- [x] 7.3 Document the CI check behavior in README and verify documentation is accurate

## 8. Integration Testing

- [x] 8.1 Run complete workflow test (propose → apply → archive) and verify all states transition correctly
- [x] 8.2 Test resume from various states and verify agent recovers correctly
- [x] 8.3 Test maintainer filtering and verify non-maintainer actions are ignored
- [x] 8.4 Test error handling and verify agent logs errors and doesn't proceed on failure
