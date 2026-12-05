# Developing this plugin

**Status:** ✅ decided — Collie Board usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

Clone it and `herdr plugin link` it ([Install](04-install.md) above), then edit in place.

- **The manifest is the plugin.** `herdr-plugin.toml` declares the actions listed in
  [Herdr actions](08-commands.md#herdr-actions), and each one shells out to `scripts/collie-board-ctl.sh`. Both are
  commented — read them, not a paraphrase of them here.
- **One asymmetry in the dev loop:** `web/` rebuilds go live with no restart (the bridge serves
  `web/dist` from disk); `bridge/` changes need `systemctl --user restart collie-board`. Build, test and
  versioning rules are in [`CLAUDE.md`](../../CLAUDE.md) — versioning is hook-enforced, so skim it before
  your first commit.
- **Why a supervised service and not a plugin pane** — [`ARCHITECTURE.md`](../../ARCHITECTURE.md) §3.
  That decision is why the manifest uses `[[actions]]` and `[[build]]` and nothing else.
- **New behaviour goes in a new file** with an `engine.onUpdate` hook, never spread across
  `server.ts`/`index.ts` — those two are the files every card in flight fights over. Nothing is
  synchronised with upstream any more ([`UPSTREAM.md`](../archive/upstream/UPSTREAM.md)).

Herdr's plugin system itself is upstream's to document:
[authoring](https://herdr.dev/docs/plugins/) ·
[CLI reference](https://herdr.dev/docs/cli-reference/) ·
[example plugins](https://github.com/ogulcancelik/herdr-plugin-examples).
