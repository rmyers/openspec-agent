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
- `.pi/sessions/` — per-issue session state (gitignored, not committed)
- `.openspec/` — OpenSpec runtime state

## Conventions

- TypeScript strict mode, no implicit any
- Minimal dependencies; prefer stdlib
- Commit message style: conventional commits
- One task at a time in a queue; resume-safe commits
