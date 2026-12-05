# Take a card in hand

**Status:** ✅ decided — 2026-12-02.

During a lot, the lead reviews, opens the PR and merges: “In the lot {name}: the lead has it”. To step in yourself:
1. Open the card → **I'll take it** (**In hand** badge).
2. Talk to the agent ([04](./04-answer-an-agent.md)), fix, commit.
3. Done → **Give back to the lead** (lot: **Take over** / **Leave it to the lead**).

**What you should see**: the journal notes “Taken in hand — the lead waits”, then “Given back to the lead”.

**Traps**
- Given back to the lead **by itself** after 2 h without a message from you (reminder at 1 h).
- Marking the card **Done** sends away the agent that would settle a merge conflict; check the unpushed commits (warning shown).
- **Detach the agent** closes its session but leaves the terminal; **Start agent** then launches a new one.
