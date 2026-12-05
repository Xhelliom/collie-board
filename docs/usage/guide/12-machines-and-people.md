# Several machines, several people

**Status:** ✅ decided — 2026-12-02.

## Drive another machine
1. On machine B: **Settings → Peers → Invite a peer** → a code (10 min, single use).
2. On machine A: **Add a peer** → B's address + **Code** → **Pair**. Option “Let {name} drive this machine too?”.
3. On the hosting machine: the project's **Settings** tab → **Offer this repo to the other machines** + **Allow launching from {peer}**.
4. On a card: **Launch on** → pick the machine.

**What you should see**: “Machine: {name} — switch”; **Test the connection** → “Reached — … offers n environment(s)”.

**Traps**
- “launch not granted by {peer}”: the other machine has not allowed it (step 3).
- “Token refused (401)”: pair again. **Revoke** / **Forget** undo a pairing.
- A card running on a peer does not change environment: **End the session on {peer}** first.

## Work with others
- **My profile**: your name and photo.
- Every action carries “by {name}”; filter by assignee.
- **Discussion** and `@name` ([08](./08-discussion-mentions.md)). Sync ~1 min.
- A lot is launched only by its creator.
