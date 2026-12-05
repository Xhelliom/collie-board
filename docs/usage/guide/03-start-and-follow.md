# Start a card and follow its progress

**Status:** ✅ decided — 2026-12-02.

## Start
1. Open the card (tap it in **Cards**).
2. **Start agent** (“Creating the worktree and starting the agent…” then “Agent started”).
3. For several cards at once: **Select**, tick, then **Run {count} cards**; **All in phase** selects a phase.

**Traps**
- “Waiting on “title” to finish”: the card depends on another (**After** field); it starts on that card's branch.
- A card holding sub-tasks does not start: start one of them.
- Beyond **Agents at once** (Settings → Agents) the start is refused.
- **Relaunch on its branch** picks up again after a session has ended.

## Follow
- **Home**: “{count} agents need you / are working”, cards to review, stuck, ready.
- **Board**: each card's state line (*starting*, *to review*, *PR open*, *blocked: …*, *merged*).
- **Card page**: **Timeline** (started → gate green → lead → reviewed → PR → finished), journal, **Show the diff**, **Report** (outcome: coded / already there / partial / nothing done).
- **Agents**: every pane; **Waiting for you** first.

**What you should see** at the end: the **To review** column then **Done**; PR open, then “merged”.

**Traps**: “its agent is gone” (*Orphaned*) → **Relaunch on its branch**. An agent that stays idle can be handed off (**Hand off to a fresh session**).
