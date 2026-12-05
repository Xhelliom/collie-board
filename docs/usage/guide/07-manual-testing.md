# Test a delivery by hand

**Status:** ✅ decided — 2026-12-02.

1. **Testing** tab (“What was delivered, to check”). Filters: **To check**, **Whole history**, **Set aside**.
2. Open a delivery: each step says what to do and **What you should see**.
3. **Go there** opens the screen concerned; **Set the test up for me** asks the orchestrator to prepare it.
4. Give your verdict: **It works** · **Not right** · **Skip**. **Check one by one** = one step at a time (keys O / N / P).

## Failures and follow-up
**Not right** is enough (optional note: “What happened?”). A **correction card** is filed in the card's phase, linked to it; **Open the correction card**.

**What you should see**: when every step is OK or skipped, the delivery is **Validated** and leaves “To check”. Counter: “{todo} to test, {ok} OK, {ko} KO”.

**Traps**
- A verdict can be changed: go back to the step, tap another button.
- **Skip** = settled, not passed.
- **Set aside** an old delivery never checked; **Put back in the queue** brings it back.
- “Obsolete” step: replaced, skipped automatically (**Undo the triage** to go back).
- No orchestrator → “Set the test up for me” gets no answer: start it ([01](./01-getting-started.md)).
