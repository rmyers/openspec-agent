# Pre-commit Setup

This project uses [pre-commit](https://pre-commit.com/) to run checks before commits.

## Installation

```bash
# Install pre-commit
pip install pre-commit

# Install the git hooks
pre-commit install

# Install hooks for all commits (optional)
pre-commit install --hook-type commit-msg
```

## Usage

Once installed, pre-commit will automatically run on `git commit`:

```bash
git commit -m "your message"
```

To run manually on all files:

```bash
pre-commit run --all-files
```

To run on specific files:

```bash
pre-commit run --files src/agent.ts
```

## What It Checks

- **ESLint**: TypeScript/JavaScript code quality and style
- **TypeCheck**: TypeScript type checking
- **Go vet**: Go proxy code quality
- **File checks**: Trailing whitespace, end-of-file, YAML/JSON/TOML syntax, large files

## Bypassing Hooks

If you need to commit without running checks (not recommended):

```bash
git commit --no-verify
```

## Updating Hooks

To update the hook versions:

```bash
pre-commit autoupdate
```

## Troubleshooting

If hooks fail unexpectedly:

```bash
# Clear the pre-commit cache
pre-commit clean

# Reinstall hooks
pre-commit uninstall
pre-commit install
```
