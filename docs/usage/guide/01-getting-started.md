# Getting started: add a project, start the orchestrator

**Status:** ✅ decided — 2026-12-02.

## Add a project
1. **Home** or **Projects** → **Add a project**.
2. In “Search a repo, or type an absolute path”, type the name, or paste the path (`/home/…/my-repo`).
3. Tap the **Add {path}** line.

**What you should see**: the project appears under “Projects in progress” (Home) with “No objective”; the board's **Repo** selector offers it.

**Traps**
- Only git repos on the machine running Herdwise are offered. A repo on another machine is driven through a peer ([12](./12-machines-and-people.md)).
- A repo otherwise shows up only once it has cards or an agent; adding it by hand keeps it in the list.

## Start the orchestrator
The orchestrator is an agent dedicated to the project: it reads the board, proposes phases, lots and a roadmap, and prepares — **it launches nothing without you**.
1. Open the project → **Project** (or **Discussion**) tab.
2. Tap **Start the orchestrator** (“Starting…” then “Orchestrator started.”).
3. Write in “Tell it what you want to plan…” then **Send**.

**What you should see**: the **Orchestrator** panel with its *active* badge, a **Memory** (its note) and the **Orchestrator discussion**.

**Traps**
- “Pick a repo…”: a repo must be selected in the board's repo filter, not “All projects”.
- Context full: “The context is filling up — renew the orchestrator” → actions menu, **Ask it to take notes** then **Start afresh**.
- The autonomy options (**Autonomy**, **Lots in parallel**…) are in this same panel; nothing starts on its own while they are off.
