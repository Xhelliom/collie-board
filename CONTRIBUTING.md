# Contributing

Collie Board is a Bun/TypeScript bridge (`bridge/`) and a React PWA (`web/`).
How it is built: [`ARCHITECTURE.md`](ARCHITECTURE.md) (its [glossary](ARCHITECTURE.md#10-glossary)
explains the French domain words). Repo rules and traps: [`CLAUDE.md`](CLAUDE.md).

## Run it

You need Bun and Herdr ([requirements](docs/usage/03-requirements.md)).

```bash
bun install && (cd web && bun install)
scripts/install-hooks.sh   # once: pre-commit and pre-push guards
bun run build              # typecheck both sides, build web/dist
bun run dev                # bridge, restarted on change
bun run web:dev            # Vite dev server
```

To run it as a Herdr plugin, see [Developing this plugin](docs/usage/14-developing-this-plugin.md).

## Test it

```bash
bun run test               # bridge and scripts
(cd web && bun run test)   # frontend (Vitest)
```

A bare `bun test` at the root skips `web/`.

## Add a `changes/` fragment

Any functional change (`bridge/`, `web/src/`, `scripts/`, the manifest) must ship a
`changes/<branch-slug>.md`, in English, in the same commit ([format](changes/README.md)). The pre-commit hook
enforces it. Never bump the version or edit `CHANGELOG.md` on a branch: CI does that on `main`, once a day.
Markdown-only changes need no fragment.

## Write an ADR

Write one when a decision closes off an option someone will reasonably propose again — when you are
explaining *why not* rather than *how*. Read the [existing ones](.adr/README.md) before reopening a
question; that page also gives the numbering and format.

## How this project is developed

The project is built with its own board: a task is a card, and a coding agent picks it up in its own
git worktree and branch. Related cards are grouped into lots. The agents follow
[`CLAUDE.md`](CLAUDE.md), and the same hooks, tests and CI apply to any contribution. You do not
need the board to contribute.

New agent adapter: [`HARNESS_CONTRIBUTING.md`](docs/reference/HARNESS_CONTRIBUTING.md).
Vulnerabilities: [`SECURITY.md`](SECURITY.md).
