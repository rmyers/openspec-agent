# Tasks

## 1. Implementation

- [x] 1.1 Update the `check-archived` job in `.github/workflows/ci.yml`: add `if: github.event_name == 'pull_request'` to the job, remove the `agent:archive` label condition, and fail whenever active changes exist in `openspec/changes/` (excluding `archive/` and `.gitkeep`); verify the YAML parses and the shell block passes `bash -n`
- [x] 1.2 Add the expected-failure note to the job name and failure output ("this test will fail until the PR is approved and the change is archived"); verify by reviewing the workflow diff

## 2. Documentation and Verification

- [x] 2.1 Update the "CI Integration" section of `docs/architecture.md` to describe the always-on gate (runs on all PRs, fails while any change is active, note about expected failure until approval and archive)
- [x] 2.2 Run `npm run lint`, `npm run typecheck`, and `npm test` to confirm no regressions; commit each completed task on branch `issue-6` and push
