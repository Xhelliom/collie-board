# A fork of Collie

**Status:** ✅ decided — Collie Board usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

<p align="center">
  <img src="../../assets/collie-hero.webp" alt="A collie herding a flock of sheep" width="640">
</p>

> 🐑 **This repository is a fork** of **[`AltanS/collie`](https://github.com/AltanS/collie)** by
> **[Altan Sarisin (@AltanS)](https://github.com/AltanS)**, MIT — the phone UI this is built on, the
> hero above included. Go star the original. Collie is a *stateless mirror*; what the fork adds is
> **memory** — a task that outlives the pane working on it. [**A fork of Collie**](#a-fork-of-collie)
> has the before/after and the credits.

This repository is a fork of **[`AltanS/collie`](https://github.com/AltanS/collie)** by
**[Altan Sarisin (@AltanS)](https://github.com/AltanS)**, MIT-licensed, and it stays MIT: `LICENSE`
keeps Altan's copyright with the fork's added below it. The hero image, the name, the phone UI's
whole shape and every line of the security posture below are Collie's work. If you want the
stateless original, take it upstream — it is smaller, and for "which agent needs me right now" it is
the better answer.

| | Collie (upstream) | Collie Board (this repo) |
|---|---|---|
| **Question it answers** | which agent needs me *now* | where is this *task*, across the sessions it took |
| **State** | none — snapshot only | `bun:sqlite`: cards, sessions, reviews, runs, journal |
| **Unit of work** | a pane | a card → its own branch, worktree and workspace |
| **Starting work** | you open a pane and type | one tap: worktree + agent + spec — or a run over a set |
| **Ending work** | you close the pane | wrap-up note, review, then merge / PR / cleanup — refusals first |
| **Writing the task** | — | dictate a dump; the copilot splits, tags and specs it (on for a new install; `COLLIE_BOARD_COPILOT=off` stops it) |
| **Layout** | phone | phone, plus a four-lane wide-screen board |
| **Plugin id** | `herdr.collie` | `herdr.collie-board` — both can be installed side by side |

Everything the fork touched that works with no card in sight — the context gauge and `$ctx` in
herdr's sidebar, finding a pane's transcript without herdr's optional integration, the reading mode,
OpenCode support, install fixes, two herdr launch races, the desktop layout, accessibility fixes —
is generic. The fork is now independent: none of it is offered upstream and nothing is rebased on it
([ADR 0059](../../.adr/0059-le-fork-est-independant-ni-briques-proposees-ni-rebase.md)).
[`UPSTREAM.md`](../archive/upstream/UPSTREAM.md) says where the fork diverged; the old ledger is archived under
[`docs/archive/upstream/`](../archive/upstream/UPSTREAM_PRS.md).
