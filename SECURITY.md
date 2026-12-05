# Security

Collie Board is **remote shell access to your machine, by design**: one API call types into a live
terminal. This page says what each barrier is worth and what is only a convention.

## Reporting a vulnerability

Use this repository's private
[GitHub Security Advisory form](https://github.com/Xhelliom/collie-board/security/advisories/new).
Do not open a public issue for an exploitable flaw. This is a personal project: no response-time
promise, no bounty.

## Supported versions

Only the latest release. Fixes ship as a new version; nothing is backported.

## Threat model

One operator, one host, one tailnet. Trusted: you, every process running as you, and everyone who
can get through your front door. There is no multi-user isolation and no command allow-list.

### Barriers

| Barrier | What it buys | What it does not |
| --- | --- | --- |
| Loopback bind (`127.0.0.1`) | No direct network access | Every local process, **of any user**, reaches the port |
| One front door, `tailscale serve` (never `funnel`) or a conforming reverse proxy | TLS and tailnet-only reach (under `tailscale serve`) | Anyone allowed through is the operator; an unlocked phone is an open shell |
| Same-origin gate | Blocks cross-site requests from ordinary web pages | A request with no `Origin` to a loopback `Host` is accepted, writes included |
| Host allowlist (`COLLIE_BOARD_PUBLIC_HOSTS`) | Blocks DNS rebinding | **Off by default**: set it |
| Tailscale identity (`COLLIE_BOARD_TRUSTED_USER`) | Rejects a different tailnet login | A request **without** the header passes |
| Device gate (`COLLIE_BOARD_DEVICE_HEADER`, behind a proxy) | Unlisted or unidentified devices cannot write | Reads stay open; off by default |
| CSP, and pane output rendered as text | Terminal output cannot become script in the app | Does nothing against a caller of the API |
| Commands spawned as argv, never through a shell | No shell injection from the bridge's own calls | The programs run can execute code: git hooks and config, the repo's gate, `bun install` scripts. Which files spawn: [ADR 0072](.adr/0072-six-fichiers-du-bridge-lancent-des-processus.md) |

### Conventions, not barriers

- **Agent vs operator is the `x-collie-pane` header**, which the caller chooses to send. A local
  agent that omits it is treated as the operator, so the "operator only" refusals stop a cooperative
  agent, not a hostile or prompt-injected one. Some sensitive routes, including the one that sets a
  repo's gate command, do not check it at all.
- **Any local process running as you is an administrator.** There is no local token.

### Not protected against

- Prompt injection, from a repository, a web page or another agent's text. Agents act with your
  privileges.
- A malicious repository. A card's repo path comes from the request that created it, with no
  allowlist; the bridge runs git and `bun install` there and pre-approves the folder in Claude
  Code's trust settings.
- Control characters in text typed into a pane: only long pastes into Claude Code are filtered.
- Local disclosure: `<state-dir>/audit.log` keeps reply text (mode 0600). The systemd unit is
  barely sandboxed ([ADR 0008](.adr/0008-the-user-unit-cannot-have-a-mount-namespace.md)).

More detail: [ARCHITECTURE.md §6](docs/architecture/06-security-model.md).

## The shared board's journal

Sharing a repo's board is opt-in per repo, off by default
([ADR 0048](.adr/0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md)). Once on, the bridge
keeps a journal in the local refs `refs/collie-board/journal` and `refs/collie-board/remote` and
**pushes it automatically to the `collie-board` branch of the chosen remote**. If that remote is
public, so is the journal.

It holds the board's history: card titles and specs, comments and other free text, runs, phases,
roadmap, git e-mail addresses, profiles (name, initials, photo), and whatever paths, log excerpts
or secrets ended up in that text.

To keep it private:

- Share only to a remote whose readers may see all of the above.
- Never `git push --mirror` (or push `refs/*`) from a checkout that has these refs: it publishes
  them even to a remote you did not share to.
- Check a remote with `git ls-remote <remote> refs/heads/collie-board 'refs/collie-board/*'`.
- To withdraw it: turn sharing off in the project settings first, then
  `git push <remote> --delete collie-board`. Treat anything already public as copied.
