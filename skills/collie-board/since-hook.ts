#!/usr/bin/env bun
// The orchestrator's UserPromptSubmit hook still calls ~/.claude/skills/collie-board/since-hook.ts — the
// skill's name before Herdwise (ADR 0076). This relay keeps that path alive. No SKILL.md here, on purpose:
// it would load the skill a second time under its old name.
import { sinceHook } from "../herdwise/since-hook.ts";

const out = await sinceHook(process.env);
if (out) console.log(out);
