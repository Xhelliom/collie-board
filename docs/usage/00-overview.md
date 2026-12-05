# Overview

**Status:** ✅ decided — Collie Board usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

**A phone Kanban for your [Herdr](https://herdr.dev) agent herd, served over Tailscale.** Dictate a
task into a card. Tap it: the board opens its own git worktree, its own herdr workspace and its own
agent, and hands it the spec. The card then moves itself as the agent works, blocks or finishes —
and when the work is done you merge it or open a PR from the same screen. Or select five cards, tap
**Run these**, and let a lead agent drive them to PRs while you're away.

Underneath is the herd mirror it inherited from [Collie](https://github.com/AltanS/collie): every
pane with a colored terminal, a slash-command palette, a special-keys pad, a reading mode over the
agent's own transcript, and a history you can scroll and search. An agent's terminal dialogs —
permission prompts, question menus, plan approvals — become native phone buttons through a
per-agent *harness adapter* ([`HARNESS_CONTRIBUTING.md`](../reference/HARNESS_CONTRIBUTING.md)). The reply box
is an ordinary text field, so your phone's own voice dictation works in it.

A Herdr plugin (thin launcher) plus a Bun/TypeScript bridge running as a `systemd --user` service,
serving a Vite + React + shadcn PWA. `bun:sqlite` holds the cards; nothing about the running herd is
ever persisted.

## How you use it

- **The herd.** Home lists every herdr pane with its state — working, blocked, idle. Open one to read
  its terminal, reply in a plain text field (phone dictation works), or tap the native buttons an
  agent's permission prompts and menus turn into. [Screens](01-screens.md).
- **A card is a task.** Dictate it, then tap *Start*: the card gets its own git worktree, herdr
  workspace and agent, handed the spec. [The board](02-the-board.md).
- **The columns move themselves.** Working → *In progress*, blocked → *Needs you*, done → *To review*;
  a vanished pane leaves the card *orphaned*, relaunchable from its last handoff.
- **Review, then ship.** A card in review shows its diff, its agent's wrap-up note and, if enabled,
  the copilot's verdict. Merge into the base or open a PR from the same screen.
- **Lots and phases.** The *Project* view plans a repo's roadmap: cards grouped into phases and lots.
  Launch a lot — or select cards and tap *Run these* — and a lead agent drives them to PRs, halting
  to you only when it must. [Runs](02-the-board.md#runs).
- **Per-repo settings.** How autonomous runs may be, whether the board is shared over git, which
  peers may drive this machine (Settings → Peers). [Board configuration](02-the-board.md#board-configuration) ·
  [peers](02-the-board.md#what-is-deliberately-not-built).

## Who is this for

You, if you run [Herdr](https://herdr.dev) agents on a machine and want to run a queue of work
through them from your phone — dictate the task on the way somewhere, start it, answer it when it
blocks, merge it when it's done. It assumes a **[Tailscale](https://tailscale.com) tailnet**: your
phone and the host are on the same tailnet, and `tailscale serve` is the only way in. It is
**single-user** — one operator per bridge, one tailnet, no multi-tenant auth; working with others goes
through a repository's [shared board](02-the-board.md#what-is-deliberately-not-built), opt-in. Read the
[security notes](16-security.md) either way.
