# Settings: what is where

**Status:** ✅ decided — 2026-12-02.

**Settings** (navigation bar) — tabs:

| Tab | Holds |
|---|---|
| **Display** | **Appearance** (light/dark/system), language, **Gallery** |
| **My profile** | name, initials, photo (visible to colleagues) |
| **Notifications** | push, **Notify when**, **Do not disturb** ([09](./09-notifications.md)) |
| **Agents** | **Agents at once**, **Follow-up cards**, **Auto handoff**, **Gate per repo**, agent templates, flows |
| **Peers** | paired machines ([12](./12-machines-and-people.md)) |
| **System** | **Updates**, **Dictation** ([10](./10-dictation-read-aloud.md)), **Backup**, **Connection**, **MCP server** |
| **About** | bridge status: version, engine, service, push, copilot, lot |

**Per-project** settings: the project's **Settings** tab (default model, autonomy, integration, offered environments).

**Traps**
- **Backup → Restore…** replaces the whole board (the bridge first exports the current state to `backups/`).
- Update: **Updates** → check, apply; the page reloads at the end.
- “Read-only” everywhere: the device is not authorised to write (**Connection**).
