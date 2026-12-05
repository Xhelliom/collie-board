# CLAUDE.md — working agreement for this repo

> **This is Herdwise.** It was born as a fork of `AltanS/collie` and is now an independent
> project: nothing is offered back upstream and nothing is rebased on it
> ([ADR 0059](./.adr/0059-le-fork-est-independant-ni-briques-proposees-ni-rebase.md)). The board's own
> rules are in [*The board*](#the-board-fork-only-rules) at the bottom.

**Herdwise** (formerly Collie Board; born from `AltanS/collie`) — a phone web UI for your Herdr agent herd, served over
Tailscale. A mobile-first PWA (Vite + React + TS + Tailwind v4 + shadcn) plus a Bun/TS bridge that
talks to Herdr's Unix socket, letting you monitor and reply to agents from a phone. The Herdr
plugin id is `herdr.herdwise` (manifest: `herdr-plugin.toml`). Orientation:
[`README.md`](./README.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md) · verified API
[`HERDR_API.md`](docs/reference/HERDR_API.md) · decisions [`.adr/`](./.adr/).

## Decision records — read before reopening a settled question

[`.adr/`](./.adr/) holds the decisions whose reasoning would otherwise live only in a PR thread —
specifically the ones that **close off an option someone will reasonably propose again**. If you're
about to argue *why not* rather than *how*, check there first; if the answer isn't there and the
decision is that shape, add one (numbering + format: [`.adr/README.md`](./.adr/README.md)).

Rules elsewhere in this file stay short and normative and link to the ADR for the argument. Don't
restate an ADR's reasoning here, and don't edit a superseded ADR into agreement with the present —
mark it superseded and write the next one.

## Language

Everything meant for the public is in **English**: `README.md`, `docs/usage/`, `changes/` fragments,
`skills/herdwise/SKILL.md`. Internal docs (`docs/dev/`, `docs/plan/`, audits) may stay in French —
[ADR 0073](./.adr/0073-everything-meant-for-the-public-is-written-in-english.md).

## Versioning — MANDATORY

This plugin is **SemVer**ed, and the version is **enforced**, so it never silently drifts. It is
**cut on `main` by CI, never on a branch**: two branches that each cut one edited the same four
files and conflicted every time — [ADR 0016](./.adr/0016-the-version-is-cut-on-main-by-ci.md). It is
cut **at most once a day, not on each merge** —
[ADR 0074](./.adr/0074-une-version-par-jour-et-non-par-fusion.md).

**The version lives in three files that must always agree, plus a matching CHANGELOG entry:**
`herdr-plugin.toml` (canonical — Herdr reads it) · `package.json` · `web/package.json` ·
newest `## [x.y.z]` heading in `CHANGELOG.md`. **On a branch you touch none of them.**

**Before committing any functional change** (anything under `bridge/`, `web/src/`, `scripts/`, or the
manifest) you MUST **add a fragment**, `changes/<branch-slug>.md` (format: [`changes/README.md`](./changes/README.md)),
**in the feature's own commit**:

1. First line, the bump:
   - `bump: patch` (`0.2.0 → 0.2.1`): bug fix / internal refactor, no behavior change.
   - `bump: minor` (`0.2.0 → 0.3.0`): new backward-compatible capability.
   - `bump: major` (`0.2.0 → 1.0.0`): breaking change to config, API, or behavior.
2. Then `### Added` / `### Changed` / `### Fixed`, **super crisp and short** — one `- ` line per
   change, no prose paragraphs. No commit hash: the release cites the commit the fragment came in
   with, which is why it lands with the feature and not after it.

That is all a branch does. A merge releases nothing: the fragment waits in `changes/`. Once a day
(04:00 UTC), or on demand for an urgent fix (`gh workflow run release.yml`),
`.github/workflows/release.yml` runs `scripts/release.ts`, provided the CI of `main`'s head is green:
all waiting fragments become one CHANGELOG entry, the biggest bump wins, the three files are aligned,
and it commits `chore(release): x.y.z`, pushes the annotated `vX.Y.Z` tag with it and creates the
GitHub Release. **Pull `main` after it** — the release commit exists only on `origin` until you do
(see ADR 0016 for what a local merge left unpushed does meanwhile). The app's update follows `main`
and waits for no tag; only the update banner does. `CHANGELOG.md` starts at 0.390.0, older entries
are in `docs/archive/`.

Doc-only changes (`*.md`) need no fragment. This is enforced, **but you are the first line**:

- `scripts/check-version.sh` (the four agree) runs inside `scripts/herdwise-ctl.sh build` and CI.
- A **git pre-commit hook** (`scripts/git-hooks/pre-commit`, activate once with
  `scripts/install-hooks.sh`): on a branch it refuses a functional commit when the branch has no
  fragment, and refuses any version cut; on `main` it takes a fragment, or — the hotfix path — a
  version bumped by hand with its CHANGELOG entry. Escape hatch for a single commit:
  `SKIP_VERSION_CHECK=1 git commit …`.

**A version cut by hand on `main` still needs its tag**: `git tag -a vX.Y.Z -m "Herdwise X.Y.Z" && git
push origin vX.Y.Z` — the `publish` job turns a pushed tag into its GitHub Release. CI tags the ones
it cuts itself. One `v<x.y.z>` tag per shipped version on the remote.

**Update notice (user-facing).** The app's in-app update banner links to the newest release's GitHub
page and shows the command to run. Pushing a `v*` tag auto-creates that GitHub Release (with the
commands) via `.github/workflows/release.yml`. **Always express user-facing update/restart
instructions as Herdr plugin actions** — `herdr plugin action invoke update --plugin herdr.herdwise`
(or `restart`) — never `herdwise-ctl.sh …` / `systemctl … collie`, which depend on the caller's cwd and
the unit name; the Herdr action runs from anywhere.

## Build / run (operational facts that are easy to forget)

- **Frontend changes** (`web/`): rebuild with `bun run build` (root) or `cd web && bun run build`.
  The bridge serves `web/dist` **from disk at request time**, so on the deployment host
  a rebuild is **immediately live — no restart**.
- **Backend changes** (`bridge/*.ts`): Bun does **not** hot-reload the service — you must
  `systemctl --user restart herdwise`. Forgetting this is the #1 "my change didn't take" trap.
- `bun run build` (root) and `herdwise-ctl.sh build` **typecheck both sides first** (root tsc + web
  tsc), then build web to `dist-staging` and swap it in atomically — a failed build never empties a
  live `web/dist`. Bare `cd web && bun run build` still skips typechecking; don't ship from it.
- **Tests:** frontend `cd web && bun run test` (Vitest + jsdom + Testing Library + MSW; no headless
  browser); backend pure-logic `bun run test` at the root (Bun's own runner — covers `checkAccess`,
  `StateEngine`, `loadConfig`); a bare root `bun test` skips `web/` (`bunfig.toml`
  `pathIgnorePatterns` — Vitest's files under Bun ran for 5 h). A **pre-push hook** (`scripts/git-hooks/pre-push`) runs **both** before
  every push — override once with `SKIP_TESTS=1 git push`. A green pre-push notes the commit (`scripts/tests-passed.sh`); the repo's gate `bun run check` then only typechecks that same commit on a clean tree, CI stays the net (audit P6). The same hook refuses a push while a file sits untracked (`scripts/check-untracked.sh`) — a diff importing a never-`git add`ed file only breaks for the reviewer; `git add` it or `.gitignore` it. The bits that genuinely need `Bun.serve` /
  `Bun.connect` (HTTP handlers, the socket client) stay unit-untested — Vitest-on-Node can't run them,
  so keep new backend logic pure/injectable enough for `bun test`, or exercise it through `web/`.
- Service: `systemd --user` unit `collie` on the deployment host; logs `journalctl --user -u herdwise -f`.
- TS is strict on both sides, with `noUnusedLocals/Parameters` everywhere. **`web/` additionally**
  enforces `verbatimModuleSyntax` + `erasableSyntaxOnly` (use `import type`, no parameter-property
  shorthand there). The **bridge** tsconfig does not enable those two — bridge code uses
  parameter-property shorthand by convention; keep each side consistent with itself.

## Frontend data layer (React Router, not TanStack)

- Data flows through **React Router** (`createBrowserRouter`, data mode): route **loaders**
  (`web/src/lib/loaders.ts`) fetch the snapshot + pane; **polling is `useRevalidator()` on an
  adaptive interval** (`web/src/hooks/use-polling.ts`); mutations are direct `lib/api.ts` calls
  followed by `revalidator.revalidate()`. There is **no TanStack Query** — don't reintroduce it.
- **A poll tick is one React commit** (`web/src/lib/tick.ts`): it fetches first, then revalidates and
  the loaders answer from those results. A component that pulls on the tick registers with
  `addTickPull` (fetch, then return how to show it) — no setState of its own when the poll settles.
- Routes: `/` (home) and `/pane/:paneId` (detail). The idle-lock in `App.tsx` COVERS the still-mounted
  `RouterProvider` (a `lib/idle.ts` module store pauses polling, not an unmount) — a pause, not a
  gate ([ADR 0007](./.adr/0007-the-idle-lock-is-a-pause-not-a-gate.md)); the router instance is
  module-scoped so it keeps its location.
- **The sheets are Vaul's.** `components/ui/sheet.tsx` is one `SheetShell` over `Drawer.Root`;
  `BottomSheet` and `SideSheet` are one `direction` apart. Don't hand-roll the drag again, and keep
  `data-vaul-no-drag` on everything below the header — that marking *is* the fix for "a drag in a
  list closes the drawer". [ADR 0003](./.adr/0003-vaul-owns-the-sheet-gesture.md).
- **PWA** via `vite-plugin-pwa` (`web/vite.config.ts`): manifest + `sw.js`, registered manually
  from `virtual:pwa-register` in `main.tsx` (bundled = CSP-safe). Install/SW need a **secure
  context** — over plain HTTP they no-op silently (Chrome insecure-origin flag, or HTTPS, to test).

## Herdr socket gotchas (see docs/reference/HERDR_API.md for the full, verified contract)

- RPC is **one-shot**: one request per connection; the server closes after one reply. `id` must be
  a **string**. Only `events.subscribe` streams.
- `pane.send_keys` grammar is **`+`-joined, not tmux**: `ctrl+c` (NOT `C-c`), `shift+tab`, `Up`,
  `Tab`, `Escape`, `Enter`, `Backspace`. `PageUp`/`Home`/`End`/`Delete` are unsupported.
- Pane output is rendered as **React text nodes** (never `innerHTML`); the ANSI parser only derives
  colors/weights. Keep it that way — it's the XSS boundary. Strict CSP + same-origin gate stay.

## Security posture (don't regress)

Loopback bind only · exactly one hardened front door — `tailscale serve` (never `funnel`) or a
conforming reverse proxy per README Variant C (`HERDWISE_SKIP_SERVE=1`) · same-origin gate · optional
identity/device gates · strict CSP. A socket call can type into a real terminal — treat the bridge as
remote shell access. Threat model: [`SECURITY.md`](./SECURITY.md).

**Herdwise manages exactly one front door: `tailscale serve`** — `herdwise-ctl.sh` publishes it, records
the mapping in `tailscale-managed-handler`, and only ever tears down a mapping matching that record.
Every other tunnel (NetBird, ZeroTier, Cloudflare Tunnel) is `HERDWISE_SKIP_SERVE=1` + README Variant
E: the operator owns the ingress, Herdwise publishes nothing. **Don't add a second managed front
door** — [ADR 0001](./.adr/0001-one-managed-front-door.md).


## The board (fork-only rules)

- **The old names are read in one place.** `COLLIE_BOARD_*` and `x-collie-pane` are translated by
  `bridge/legacy-names.ts` (and `adopt_legacy_env` in the ctl script), nowhere else; formats keep their
  name (DB, backup `kind`, journal refs) — [ADR 0076](./.adr/0076-collie-board-devient-herdwise-anciens-noms-acceptes.md).
- **New behaviour goes in new files with a hook, not into `server.ts`/`index.ts`.** Those two are
  the files every card in flight fights over.
- **No new poll loop.** Anything periodic hangs off `engine.onUpdate`. If it's expensive, throttle it
  *inside* the consumer (see `ContextTracker`), don't add a timer.
- **A board event that notifies must say how it retracts.** The board may raise its own alerts, in
  the herd's slot and nowhere else — no second tag, no second channel, no per-event preference. But a
  fact with no readable predicate for when it stops being true goes to the bell or nowhere: coalesced
  into the slot it would announce a stale state for ever. And a fact **a pane already signals** is not
  the board's to raise — the board's alerts are the ones no pane could send; `reconcile()` writing a
  column is the pane speaking, not the board.
  [ADR 0011](./.adr/0011-the-board-may-raise-an-alert-that-can-retract.md) (census and per-event
  reasoning: [NOTIFY_AUDIT.md](docs/dev/NOTIFY_AUDIT.md) §6).
- **`card` durable, `session` ephemeral.** Never persist runtime state. If a fact can be read from
  the snapshot, read it from the snapshot.
- **Provenance is derived, never declared.** A card an agent files on its own is marked `agent` from
  the `x-herdwise-pane` header it sends; `origin`/`originCardId` stay out of the create allowlist, so
  no body can claim them — [ADR 0010](./.adr/0010-an-agent-filed-card-is-traced-on-the-card.md).
- **Ignore a `disconnected` snapshot.** Every consumer of `EngineSnapshot` must bail on it; a socket
  blip must never look like "the whole herd vanished".
- **Never call `agent.start` or `agent.prompt` directly.** Use `launchAgent()` and
  `promptAndConfirm()` — they carry three live-verified herdr races (see `ARCHITECTURE.md` §9). A
  direct call is how you get a pane with a shell prompt and no agent in it.
- **Only these bridge files spawn a process:** `git.ts` (`git`, `gh`), `gate.ts` (the operator's
  per-repo gate), `deps.ts` (`bun install`, through `gate.ts`), `transcribe.ts` (`whisper-cli`),
  `usage.ts` (`claude`), `proc.ts` (`ps`), `rollback.ts` (`herdr`). argv elements, never a shell; a
  client-supplied file path is validated and always follows `--`; a gate is never read from the repo.
  Another spawn needs an ADR —
  [ADR 0072](./.adr/0072-six-fichiers-du-bridge-lancent-des-processus.md).
- **The skill that documents the API lives here: `skills/herdwise/SKILL.md`**, linked into
  `~/.claude/skills` by `scripts/install-skill.sh`. Edit it in the repo, never the copy under `~/.claude`.
  `bridge/skill.test.ts` fails when a route is added without being documented in it or listed there as
  the operator's own, and when it documents a route that is gone.
- **The copilot spends the user's quota.** A new install turns it on (`.env.example` writes
  `HERDWISE_COPILOT=on`); the code default stays off, so an upgrade never changes an existing
  install's setting. Serialised to one request, and reviews from `--stat` — never the full diff.
  [ADR 0062](./.adr/0062-le-copilote-est-actif-a-l-installation-pas-a-la-mise-a-jour.md).
- **The bridge does not know its consumers.** Anything that wants what the board knows — a voice
  assistant, a script, another app — integrates by polling `/api/notifications/log` and writing back
  through the card routes. Never the reverse: no sink beside push/bell/digest, no outbound client, no
  config named after a consumer. The one MCP server is `bridge/mcp.ts`: stdio, launched by the client,
  a thin translator over this same HTTP API — no second path, no decision of its own, it relays
  `HERDR_PANE_ID` as `x-herdwise-pane` so an agent stays an agent ([ADR 0039](./.adr/0039-the-mcp-server-is-stdio-and-the-callers-pane-header-says-who-it-is.md)).
  Never serve MCP from the bridge: `checkAccess` and the CSP stay as they are. [ADR 0013](./.adr/0013-the-bridge-does-not-know-its-consumers.md).
- **A gauge that might be wrong is worse than no gauge.** Only claim `context = true` in
  `adapters/agents.toml` for a transcript format `latestUsage()` has actually been verified against.
