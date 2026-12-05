# Create a card

**Status:** ✅ decided — 2026-12-02.

A card is a task that outlives the pane working on it.

1. **Cards** tab → **New card**.
2. Pick the **Repo** (long press to hide one).
3. Write — or **Dictate** ([10](./10-dictation-read-aloud.md)) — in “What needs doing (dictate away)”. **Attach a screenshot** if useful.
4. Optional: **Tag**, **Agent** (harness), **Base ref**, the “Non-code work” box (delivers a document, no gate or CI).
5. **Add to backlog**.

**What you should see**: the toast “Card created: “title””; the card lands in **To do**, state *ready to start*. The copilot may rewrite the text (“the copilot is writing it”) and split it into sub-tasks.

**Traps**
- A dictated card gets reworded: the text changes after a minute. Fix it with **Correct with the copilot** (card page → *Rework*), or **Edit** to touch it up by hand.
- No repo set → no agent can be started (“Set a repo path on this card to start an agent on it.”).
- Too small for a card? **Convert into an action** turns it into an action on another card.
