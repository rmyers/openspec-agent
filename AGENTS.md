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

- Whenever you are asked to change the code or propose a change, start a new branch (this applies to work on this repo)
- TypeScript strict mode, no implicit any
- Minimal dependencies; prefer stdlib
- Commit message style: conventional commits
- One task at a time in a queue; resume-safe commits
- Proposals should update `docs/` with architecture changes
