# Install

**Status:** ✅ decided — Collie Board usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

**The short version** — from a checkout, one bootstrap then one start:

```bash
bash scripts/collie-board-ctl.sh setup     # preflight, link the plugin, write the security config
herdr plugin action invoke start --plugin herdr.collie-board
```

`setup` exists for one reason: it derives `COLLIE_BOARD_TRUSTED_USER` and `COLLIE_BOARD_PUBLIC_HOSTS`
from `tailscale status`. Those are the two settings that turn "anyone on my tailnet has a shell on
this box" into "only me", and they are exactly the two people skip. It also notices when your tailnet
has no HTTPS certificate and configures the http fallback instead of letting `serve` fail.

It never overwrites a `.env` you already have — it tells you what's missing and leaves the file
alone. It starts nothing and publishes nothing; `start` is the step that puts you on the tailnet.

The long version, and every deployment variant, follows.

On the host, not your phone. Two ways in — both point at
[`Xhelliom/collie-board`](https://github.com/Xhelliom/collie-board), this fork. Installing
[upstream Collie](https://github.com/AltanS/collie) instead gets you the stateless mirror and no
board; the plugin ids differ (`herdr.collie` vs `herdr.collie-board`), so the two can also coexist.

**From GitHub (turnkey)** — Herdr clones and builds for you:

```bash
herdr plugin install Xhelliom/collie-board
herdr plugin action invoke start --plugin herdr.collie-board
```

**From a local clone (for development)** — registered by path:

```bash
git clone https://github.com/Xhelliom/collie-board.git && cd collie-board
herdr plugin link "$(pwd)"
herdr plugin action invoke start --plugin herdr.collie-board
```

They differ only in *when* the UI builds: a GitHub install builds at install time (the manifest's
`[[build]]` step); a linked clone builds on first `start`. Either way, `start` does four things:

1. **builds** `web/dist` if it's missing (typechecked, staged, swapped in atomically),
2. **starts the bridge** as the `systemd --user` service `collie-board` (`nohup` fallback without systemd),
3. **publishes it on the tailnet** — literally `tailscale serve --bg 8788`: HTTPS on the host's
   MagicDNS name, `:443 → 127.0.0.1:8788`, tailnet-only,
4. **prints the banner** with the URL to open — walked through line by line in
   [First run](06-first-run-what-you-ll-see.md).

> No Herdr? Run `scripts/collie-board-ctl.sh start` directly — same effect (config then lives in
> `~/.config/collie-board/.env`).

## Installing Herdr

**Install Herdr** (≥ 0.7.0; commands from [herdr.dev/docs/install](https://herdr.dev/docs/install/))

```bash
# macOS / Linux  (or: brew install herdr)
curl -fsSL https://herdr.dev/install.sh | sh
```

```powershell
# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -c "irm https://herdr.dev/install.ps1 | iex"
```

Then `herdr --version` in a fresh terminal. Not found? The install directory isn't on your `PATH` yet.

## How the bridge is kept running

| Host | How the bridge is kept running | After a reboot |
| --- | --- | --- |
| **Linux** | `systemd --user` service `collie-board`, auto-restarting | Starts by itself once you run `loginctl enable-linger $USER` ([Surviving reboots](06-first-run-what-you-ll-see.md#surviving-reboots)). |
| **macOS** | No systemd: a `nohup` background process with a pidfile | Not restarted — nothing ships a `launchd` agent. Run the `start` action again after a reboot. |
| **Windows** | Experimental: a scheduled task at your logon (not a service, not elevated), restarting the bridge when it dies; no `tailscale serve` yet | Starts by itself at your next logon. Follow [Windows (experimental)](11-windows-experimental.md) — Bun, PATH, front door. |

The `start`, `stop`, `restart`, `uninstall`, `status`, `url` and `version` actions run
`bun scripts/ctl.ts`, so **`bun` must be on the `PATH` of the Herdr server** — the one it inherited
from the terminal that started it ([ADR 0050](../../.adr/0050-every-action-runs-ctl-ts-because-herdr-allows-one-command-per-id.md)).
`setup` and `update` don't need it.

## On the phone

**Open it on your phone.** Open the `tailnet` URL from the banner (`herdr plugin action invoke url
--plugin herdr.collie-board` prints it again) with the phone's Tailscale app connected, then install
it as an app: **iOS** Safari → share → *Add to Home Screen*; **Android** Chrome → ⋮ → *Install app*.
You should see your herd. Then [Configure](07-configure.md) to close the two startup warnings.
