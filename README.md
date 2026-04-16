# Autonomous Coding Harness

A lightweight harness that implements a **Planner → Generator ⇄ Evaluator** multi-agent loop to autonomously implement software features from a specification.

Given a `SPEC.md` and a target project directory, Loop Lab:

1. **Initializes** — parses the spec and produces a prioritised `feature_list.json`
2. **Plans** — for each feature, a planner agent writes a detailed implementation plan and a verifiable sprint contract
3. **Generates** — a generator agent implements the feature against the plan
4. **Evaluates** — an evaluator agent tests the implementation against the sprint contract
5. **Iterates** — if the verdict is `NEEDS_WORK`, the generator retries (up to 5 sprints)
6. **Commits** — approved features are committed to git automatically

## Requirements

- Node.js 18+
- [pnpm](https://pnpm.io/)
- [Claude Code CLI](https://claude.ai/code) (`claude` in PATH)
- `ANTHROPIC_API_KEY` environment variable set

## Installation

```sh
pnpm install
```

## Usage

```sh
pnpm dev --project-dir <path/to/target/project> [options]
```

### Options

| Flag                    | Default      | Description                                                 |
| ----------------------- | ------------ | ----------------------------------------------------------- |
| `--project-dir <path>`  | _(required)_ | Target project directory to build into                      |
| `--model <alias>`       | `sonnet`     | Model for generator + evaluator (`sonnet`, `opus`, `haiku`) |
| `--plan-model <alias>`  | `opus`       | Model for planner only                                      |
| `--start-feature <n>`   | `1`          | Resume from feature N (1-based)                             |
| `--plan-budget <$>`     | `20`         | Max USD per planner session                                 |
| `--generate-budget <$>` | `30`         | Max USD per generator sprint                                |
| `--evaluate-budget <$>` | `10`         | Max USD per evaluator session                               |
| `--help`                |              | Print usage                                                 |

### Example

```sh
ANTHROPIC_API_KEY=sk-... pnpm dev \
  --project-dir ../my-app \
  --model sonnet \
  --plan-model opus \
  --generate-budget 40
```

## Project layout (target project)

After running, the harness writes the following into `<project-dir>`:

```
features/
  feature_list.json     # generated feature list
  index.md              # progress tracker
  F1-plan.md            # planner output per feature
  F1-draft-1.md         # generator notes per sprint
  F1-eval-1.md          # evaluator verdict per sprint
  F1-done               # sentinel written on approval
logs/
  <run-id>-run.log      # master run log
  <run-id>-F1-plan.log  # per-session logs
  ...
```

## How to prepare a project

1. Write a `SPEC.md` in your target project directory describing the features to build.
2. Run the harness — if `features/feature_list.json` does not exist, the initializer runs first to generate it from `SPEC.md`.
3. To resume a partial run, use `--start-feature <n>` or simply re-run (already-approved features are skipped automatically).

## Architecture

```
src/
  index.ts       CLI entry point — arg parsing, orchestration
  agent.ts       Session runner + three-agent phase logic (Planner, Generator, Evaluator)
  progress.ts    Feature list, index, verdict tracking, directory helpers
  prompts.ts     Template loader for prompts/
  security.ts    Bash command allowlist hook

prompts/
  initializer.md  Prompt: parse SPEC.md → feature_list.json
  planner.md      Prompt: feature → plan + sprint contract
  generator.md    Prompt: implement the sprint
  evaluator.md    Prompt: test against sprint contract → APPROVED / NEEDS_WORK
```

Each agent session is a separate `claude` CLI invocation with `--output-format stream-json` and a per-session USD budget cap.

## Security

`src/security.ts` exports a `bashSecurityHook` that restricts agent Bash calls to an explicit allowlist of commands. Wire this hook into your Claude Code settings to prevent agents from running arbitrary shell commands.

## Scripts

| Command          | Description                 |
| ---------------- | --------------------------- |
| `pnpm dev`       | Run the harness             |
| `pnpm build`     | Compile with tsup           |
| `pnpm typecheck` | Type-check without emitting |
| `pnpm lint`      | Lint with Biome             |

## License

MIT
