# 0073 — Everything meant for the public is written in English

**Status:** Accepted
**Date:** 2026-12-05

## Context

The pre-publication review (finding I3, [`revue-publication-2026-12.md`](../docs/dev/revue-publication-2026-12.md))
found the repo mixing French and English in what an outside reader sees: the task-by-task guide was
French, and so were pending release notes and parts of the board skill. The maintainer works in
French, and so do many internal working documents. The operator decided on 2026-12-05.

## Decision

Write everything meant for the public in English:

- `README.md`;
- `docs/usage/`, guide included, naming screens and buttons as the English UI shows them
  (`web/src/i18n/messages/`);
- release notes, i.e. the [`changes/`](../changes/README.md) fragments;
- the board skill, `skills/collie-board/SKILL.md`.

Internal documents (`docs/dev/`, `docs/plan/`, audits) may stay in French.

## Consequences

- The French guide is replaced by the English one.
- Literal strings stay verbatim where a document quotes them (text the bridge types into a pane, a
  name an agent must write), even when French. Translating them is a code change.
- This is about documents. It changes nothing about the UI, which follows the operator's language
  ([ADR 0024](./0024-the-board-speaks-the-operators-language-through-a-typed-catalog.md)), nor about
  what the skill or the help agent tells an agent to reply in.
- Existing `CHANGELOG.md` entries are not rewritten by this decision.
- Documents not named above are not settled here.
