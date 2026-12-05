# Security — read before you run it

**Status:** ✅ decided — Collie Board usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

Threat model and how to report a flaw: [`SECURITY.md`](../../SECURITY.md).

**Collie is remote shell access to your machine, by design.** One bridge call types arbitrary
keystrokes into a live terminal pane, so anyone who can reach the URL can read every pane (source,
secrets, env, agent output) and run any command as your user. No sandbox, no command allow-list
(that would defeat the purpose). Treat the URL like a root login.

Five sharp edges:

- **It acts as _you_**, with your full privileges — `~/.ssh`, `git push --force`, `rm -rf`, `sudo`.
- **It's reachable by every uid on the host, not just yours.** Herdr's socket is a file, so its
  permissions keep other local users out; Collie's port is TCP, so they're all in. An agent you
  deliberately ran as another user to contain it can still `curl 127.0.0.1:8788` and type into any
  pane. Set the device gate below if that uid boundary was your containment — but it gates **writes
  only**. Snapshots, pane output and transcript history stay readable by any local uid, so the gate
  bounds damage, not disclosure
  ([Variant B](10-deployment-variants-02-variant-b-identity-aware-proxy-per-device-author.md),
  [ARCHITECTURE.md §6](../../ARCHITECTURE.md#6-security-model)).
- **Access is device-level, not person-level.** Tailscale proves the device, not who's holding it.
  No password, no session — an unlocked or stolen phone (or anyone else on your tailnet) is an open
  shell. The idle-lock is UX, not auth. Every write action (replies, keys, uploads, pane/tab
  create/close) is appended to `<state-dir>/audit.log`, so there is at least a trail — but a trail
  is not a gate.
- **One bridge fronts _every_ session.** With `COLLIE_BOARD_MULTI_SESSION` on (the default), the bridge
  discovers and serves every named Herdr session under your config root — a private or sandbox
  session (e.g. `collie-demo`) is readable and drivable through the same URL as your primary, and the
  set is rescanned periodically. Set `COLLIE_BOARD_MULTI_SESSION=0` to serve only the primary session.
- **The board touches your repositories, not just your terminals** — this fork's own widening of the
  surface. A card creates a git worktree and a branch; the integration taps run `git merge --no-ff`
  into your main checkout, `git push`, and `gh pr create` with whatever credentials `gh` already
  holds. Commands are spawned as argv, never through a shell, and every board write goes through the
  same `guard()` and the same audit log as typing into a pane. None of that changes the conclusion:
  someone who reaches the URL can also move code into your default branch.

It's built single-user and tailnet-only. The defenses:

- **Loopback bind only** (`127.0.0.1`) — never `0.0.0.0`.
- **Exactly one hardened front door** — either `tailscale serve` (default, Variant A: terminates
  TLS, injects the identity header) or a conforming reverse proxy
  ([Variant C](10-deployment-variants-03-variant-c-reverse-proxy-as-the-only-front-door-n.md)). Never
  `tailscale funnel`, never a bare port.
- **Optional identity gate** — set `COLLIE_BOARD_TRUSTED_USER` to reject any tailnet login but yours. A
  non-loopback request must carry a matching `Tailscale-User-Login`: a mismatching one and an absent
  one (a tagged or shared node) are both refused. Loopback (local agents) is exempt, and so is
  `COLLIE_BOARD_SKIP_SERVE=1`, where no tailscale injects it.
- **Optional per-device gate** — behind a proxy that injects a device-identity header, set
  `COLLIE_BOARD_DEVICE_HEADER` + `COLLIE_BOARD_DEVICE_ALLOWLIST` so only allowlisted devices can drive agents;
  any other device is read-only, and so is a request that arrives without the header at all. Off by
  default; revoke a device by dropping it from the list.
  See [Deployment variants](10-deployment-variants.md) for the proxy this requires.
- **Same-origin gate + strict CSP**; pane output renders as React text nodes, never `innerHTML`.
- **Host allowlist, on by default** — the bridge answers only a loopback Host, the machine's tailnet
  name (read from `tailscale status` at startup), the hosts in `COLLIE_BOARD_PUBLIC_HOSTS` and the
  `COLLIE_BOARD_ALLOWED_ORIGINS` hosts; any other Host is refused before the origin logic runs, which
  defeats DNS rebinding. Behind a reverse proxy, list its hostname. `COLLIE_BOARD_ANY_HOST=1` turns
  the check off.

> 🚫 **Never `tailscale funnel` this** — funnel exposes it to the public internet; `serve` keeps it
> tailnet-only. There is no scenario where funneling Collie is correct.

Narrow the blast radius with Tailscale ACLs and `COLLIE_BOARD_TRUSTED_USER`. Provided as-is, no warranty.
