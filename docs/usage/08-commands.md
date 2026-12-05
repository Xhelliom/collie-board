# Commands

**Status:** ✅ decided — Herdwise usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

Every command works two ways: the **control script** on the host (`scripts/herdwise-ctl.sh <cmd>`) or
the equivalent **Herdr action** (`herdr plugin action invoke <cmd> --plugin herdr.herdwise`, written
below as `invoke <cmd>`). The ones you'll actually use:

| Action | Control script | Herdr action |
| --- | --- | --- |
| **Start** — build if needed, serve, print the URL | `herdwise-ctl.sh start` | `invoke start` |
| **Stop** — pause the bridge; removes nothing | `herdwise-ctl.sh stop` | `invoke stop` |
| **Restart** | `herdwise-ctl.sh restart` | `invoke restart` |
| **Status** — the *Herdwise is running* banner + URLs | `herdwise-ctl.sh status` | `invoke status` |
| **URL** — print the tailnet URL | `herdwise-ctl.sh url` | `invoke url` |
| **Version** — the running version (`0.x.y+sha`) | `herdwise-ctl.sh version` | `invoke version` |
| **Update** — advance the checkout + rebuild + restart | `herdwise-ctl.sh update` | `invoke update` |
| **Uninstall** — remove the service; keep `.env` + checkout | `herdwise-ctl.sh uninstall` | `invoke uninstall` |
| **Logs** — tail the journal / log file | `herdwise-ctl.sh logs` | — (script only) |

`start` and `status` end with the **Herdwise is running** banner — annotated line by line in
[First run](06-first-run-what-you-ll-see.md). Its version comes from the *served* bundle stamp, so it's
the authoritative "what's running" — note `herdr plugin list --json` shows a different value cached
at `plugin link` time; for a linked clone `update` re-links automatically so that self-heals (to
force it: `herdr plugin link "$(pwd)"`), and on Herdr ≥0.8.0 the manifest is re-read from disk
anyway. **Through a Herdr action you get Herdr's JSON envelope, not the
banner** — the human-readable output is the action's *captured stdout*, read with
`herdr plugin log list --plugin herdr.herdwise` (or run the control script directly to see it inline).
`build` · `serve` · `unserve` are script-only too.

## Herdr actions

Herdwise registers these actions in `herdr-plugin.toml`; invoke any with
`herdr plugin action invoke <id> --plugin herdr.herdwise` (list them live with
`herdr plugin action list --plugin herdr.herdwise`):

| `<id>` | Title | What it does |
| --- | --- | --- |
| `setup` | Set up (preflight + config) | Preflight, link the plugin, derive the two security settings. Starts and publishes nothing |
| `start` | Start web bridge | Build if needed, start the service, `tailscale serve`, print URL + banner |
| `stop` | Stop web bridge | Pause the bridge; removes nothing |
| `restart` | Restart web bridge | `stop` + `start` |
| `status` | Bridge status | The *Herdwise is running* banner — readiness ✓/⚠, version, URLs |
| `url` | Show bridge URL | Print the tailnet URL |
| `version` | Show version | Print the running version (`0.x.y+sha`) |
| `update` | Update plugin | Advance the checkout (pull, or fetch + re-detach) + rebuild + restart |
| `uninstall` | Uninstall web bridge (remove service) | Tear down the service (keeps `.env` + checkout) |
