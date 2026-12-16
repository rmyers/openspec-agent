# openspec-agent

Agent that polls a configured git repo for labeled issues and executes OpenSpec changes via the pi.dev SDK.

## Commands

- `npm install` — install dependencies
- `npm run build` — compile TypeScript
- `npm run lint` — lint source files
- `npm run typecheck` — type-check TypeScript
- `openspec init` — initialize OpenSpec (done once)
- `openspec view` — view OpenSpec specs and changes

## Project structure

- `src/` — TypeScript source
- `openspec/` — OpenSpec runtime state
- `docs/` — Architecture and design documentation

## Conventions

- Start a new branch as the first operation whenever you are asked to change the code or propose a change; never commit to main (this applies to work on this repo)
- When a task is completed, immediately check its checkbox in tasks.md, then immediately commit the change to the branch before doing anything else
- TypeScript strict mode, no implicit any
- Minimal dependencies; prefer stdlib
- Commit message style: conventional commits
- One task at a time in a queue; resume-safe commits
- Proposals should update `docs/` with architecture changes
- Update the CHANGELOG.md with each change
