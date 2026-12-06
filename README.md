<img src="docs/media/herdwise-mascot.svg" alt="The Herdwise mascot: a red kelpie wearing a yellow headset" width="96" align="right">

# Herdwise

**You talk to an orchestrator — even out loud, live. It splits your project into phases and batches,
agents carry them out on their own, and you follow everything from your phone, across your machines,
as a team.**

Herdwise is a phone-first Kanban for your [Herdr](https://herdr.dev) agents, served over Tailscale —
formerly Collie Board, born as a fork of [AltanS/collie](https://github.com/AltanS/collie).

<p align="center">
  <a href="docs/media/demo.mp4"><img src="docs/media/demo.webp" alt="Herdwise in 30 seconds: orchestrator, project, GPT Live, autonomy, batches, collaboration, multi-machine" width="800"></a>
  <br><sub>The seven things it does, in 30 seconds — <a href="docs/media/demo.mp4">watch it with sound</a>. Every project on screen is invented.</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/media/demo-1-orchestrator.png" alt="Orchestrator: one agent you talk to plans the work" width="400"><br><sub><b>Orchestrator</b> — one agent you talk to plans the work</sub></td>
    <td align="center" width="50%"><img src="docs/media/demo-2-project.png" alt="Project: a roadmap, cut into phases" width="400"><br><sub><b>Project</b> — a roadmap, cut into phases</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/demo-3-gpt-live.png" alt="GPT Live: a live voice call with the orchestrator" width="400"><br><sub><b>GPT Live</b> — a live voice call with the orchestrator</sub></td>
    <td align="center" width="50%"><img src="docs/media/demo-4-autonomy.png" alt="Autonomy: it launches the next batch itself, within your limits" width="400"><br><sub><b>Autonomy</b> — it launches the next batch itself, within your limits</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/demo-5-batches.png" alt="Batches: one agent per card, a lead agent checks the work" width="400"><br><sub><b>Batches</b> — one agent per card, a lead agent checks the work</sub></td>
    <td align="center" width="50%"><img src="docs/media/demo-6-collaboration.png" alt="Collaboration: a board shared with your team through git" width="400"><br><sub><b>Collaboration</b> — a board shared with your team through git</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/media/demo-7-multi-machine.png" alt="Multi-machine: every paired machine in one app" width="400"><br><sub><b>Multi-machine</b> — every paired machine in one app</sub></td>
  </tr>
</table>

## What it does

1. **Orchestrator** — one agent per project that you talk to: it reads the board and prepares cards, phases, batches and the roadmap.
2. **Project** — a roadmap (vision, steps, later ideas), phases that group cards, and goals you declare reached.
3. **GPT Live** — a live voice call with the orchestrator or any agent (needs your own paid OpenAI key; the voice speaks French today).
4. **Autonomy** — off by default; allow it per project and the orchestrator launches the next planned batch itself, within your limits.
5. **Batches** — pick a set of cards: each gets its own git worktree and agent, a lead agent checks the work and PRs are opened; it halts to you when stuck.
6. **Collaboration** — opt in per repository to share its board with other people through git, with profiles, assignees, discussions and mentions.
7. **Multi-machine** — pair your machines with a one-time code, follow them from one app and launch cards on the repositories they offer.

A card is one task: its own branch, a diff and a review on your phone, then merge or PR.
More: [overview](docs/usage/00-overview.md) · [screens](docs/usage/01-screens.md) · [the board and runs](docs/usage/02-the-board.md) · [task-by-task guide](docs/usage/guide/README.md).

## What you need

- [Herdr](https://herdr.dev) ≥ 0.7.0, which runs your agents and hosts this plugin.
- [Bun](https://bun.sh), on the `PATH` of the Herdr server.
- [git](https://git-scm.com), plus the optional [`gh`](https://cli.github.com) to open pull requests.
- [Tailscale](https://tailscale.com) on the host and the phone (or [your own front door](docs/usage/10-deployment-variants.md)).
- Linux or macOS; Windows is [experimental](docs/usage/11-windows-experimental.md).

## Quick install

Read [Security](#security) first. Then, on the machine your agents run on:

```bash
herdr plugin install Xhelliom/collie-board
herdr plugin action invoke setup --plugin herdr.herdwise   # preflight + security config
herdr plugin action invoke start --plugin herdr.herdwise   # prints the URL for your phone
```

Open the URL on your phone and add it to the home screen. Details: [install](docs/usage/04-install.md) · [first run](docs/usage/06-first-run-what-you-ll-see.md).

## How this project is built

Herdwise is built by agents driven by this very board. What keeps them in line: written decision
records ([`.adr/`](.adr/)), tests on the bridge and the web app, git hooks, and CI on top. It is a
personal, single-operator project: expect it to move fast, and read the code before you trust it.

## Security

Herdwise is **remote shell access to your machine, by design**: treat its URL like a root login.
Keep it behind `tailscale serve` or a conforming reverse proxy, **never `tailscale funnel`**.
Read [`SECURITY.md`](SECURITY.md) (threat model, reporting) and the [security notes](docs/usage/16-security.md).

## Documentation

- [Requirements](docs/usage/03-requirements.md) · [Install](docs/usage/04-install.md) · [herdr-core (`hc`)](docs/usage/05-herdr-core-hc-the-default-engine-for-new-launche.md) · [First run](docs/usage/06-first-run-what-you-ll-see.md)
- [Configure](docs/usage/07-configure.md) · [Board configuration, endpoints and MCP server](docs/usage/02-the-board.md#board-configuration)
- [Commands and Herdr actions](docs/usage/08-commands.md) · [Update, backup, uninstall](docs/usage/09-manage-update.md)
- [Deployment variants](docs/usage/10-deployment-variants.md):
  - <a name="variant-a--tailscale-serve--person-identity-default"></a>[A — `tailscale serve` + person identity (default)](docs/usage/10-deployment-variants-01-variant-a-tailscale-serve-person-identity-defaul.md)
  - <a name="variant-b--identity-aware-proxy--per-device-authorisation"></a>[B — identity-aware proxy + per-device authorisation](docs/usage/10-deployment-variants-02-variant-b-identity-aware-proxy-per-device-author.md)
  - <a name="variant-c--reverse-proxy-as-the-only-front-door-no-tailscale"></a>[C — reverse proxy as the only front door](docs/usage/10-deployment-variants-03-variant-c-reverse-proxy-as-the-only-front-door-n.md)
  - <a name="variant-d--off-host-identity-proxy-over-the-tailnet"></a>[D — off-host identity proxy over the tailnet](docs/usage/10-deployment-variants-04-variant-d-off-host-identity-proxy-over-the-tailn.md)
  - <a name="variant-e--any-other-mesh-or-tunnel-netbird-zerotier-cloudflare-tunnel"></a>[E — any other mesh or tunnel](docs/usage/10-deployment-variants-05-variant-e-any-other-mesh-or-tunnel-netbird-zerot.md)
- [Windows (experimental)](docs/usage/11-windows-experimental.md) · [Web Push](docs/usage/17-web-push.md) · [Troubleshooting](docs/usage/12-troubleshooting.md)
- [Architecture](docs/usage/13-architecture.md) ([full design](ARCHITECTURE.md), [Herdr socket API](docs/reference/HERDR_API.md))
- [Developing this plugin](docs/usage/14-developing-this-plugin.md) ([contributing](CONTRIBUTING.md), [conventions](CLAUDE.md), [harness adapters](docs/reference/HARNESS_CONTRIBUTING.md)) · [Changelog](CHANGELOG.md)

---

Born as a fork of [Collie](https://github.com/AltanS/collie) by [Altan Sarisin](https://github.com/AltanS) (MIT), now [independent](.adr/0059-le-fork-est-independant-ni-briques-proposees-ni-rebase.md) — [the story](docs/usage/15-fork-of-collie.md).
