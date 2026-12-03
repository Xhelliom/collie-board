---
name: collie-board
description: >-
  Read and write the Collie Board kanban from any conversation, over its local
  HTTP API. Use this skill when the user wants work turned into board cards —
  "put that in the board", "create tasks from this audit / review / TODO list",
  "file these findings" — or wants to query the board: list cards, read one,
  check what is in progress or blocked, update a status. The board is Collie
  Board's durable card layer (bridge on 127.0.0.1); each card can later be
  started as a real herdr agent in a git worktree, from the phone UI. Also use
  it to send the user a push notification on their phone from a herdr pane —
  "notify me", "ping me when…", reporting progress on a long task while they
  are away. Also use it to PLAN a project on the board — "put these cards in a
  phase", "group them into lots", "draft / update the roadmap" — phases, lots
  (planned runs) and the per-repo roadmap. You prepare; the user launches. Also use it to answer
  a message that starts with « [vocal] ».
---

# Collie Board — cards over the local HTTP API

## Aider un utilisateur

Quand on te demande **comment utiliser l'app** (« comment je fais X dans Collie Board ? »), lis le guide
**avant** de répondre : `docs/usage/guide/README.md` (index par tâche), puis la page de la tâche. Via le
board : `GET /api/docs/file?repo=<chemin du dépôt collie-board>&path=docs/usage/guide/<page>.md`
(`read_project_docs` en MCP) ; ou le fichier dans le dossier d'installation du plugin.
Réponds en **français**, en donnant le **chemin dans l'app** (ex. « Réglages → Système → Dictée →
Télécharger ») avec les noms exacts des écrans et boutons. Si le guide ne couvre pas la question, dis-le
plutôt que d'inventer. **Ne fais jamais à la place de l'utilisateur** un geste qui lui est réservé
(télécharger un modèle, enregistrer une clé OpenAI, lancer ou valider un lot, appairer une machine) :
l'API répond `403` à un pane — explique où appuyer.

The bridge already exposes everything. There is no CLI: use `curl`. (An MCP server, `bridge/mcp.ts`, wraps this same API for
MCP clients; same guards, `HERDR_PANE_ID` (or hc's `HC_TERMINAL_ID`) relayed as `x-collie-pane`. Its `message_orchestrator(repoPath, text)` types `[vocal] <text>` into the live orchestrator's pane — a message from the operator by voice; it starts nothing if none lives. `notify` is offered only to a client with a pane. `project_roadmap(repoPath, format?, phase?)` reads the roadmap — `md` or `steps`, clipped — then the cards of the open phases, or of one, with status, flow and lot.) Works **only on the machine running the bridge** — the API is bound to
loopback, and a loopback request with no `Origin` header is what the gate lets
write.

## Base URL

`http://127.0.0.1:8788` by default (`COLLIE_BOARD_PORT` overrides it).

Check it is up before anything else — a non-200 means the service is down
(`systemctl --user status collie-board`), not that the request was wrong:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8788/api/cards
```

If it answers `403`, the deployment has the optional device gate on
(`COLLIE_BOARD_DEVICE_HEADER`); reads still work, writes need that header. Say so
rather than retrying.

## Read

```bash
curl -s http://127.0.0.1:8788/api/cards            # every card, with live agent state
curl -s 'http://127.0.0.1:8788/api/cards?view=summary'  # the light list (below)
curl -s http://127.0.0.1:8788/api/cards/<id>       # one card + journal, sessions, reviews, children
curl -s http://127.0.0.1:8788/api/repos            # repos the board knows about (for repoPath); ?branches=1 adds defaultBranch (slow: git per repo)
curl -s http://127.0.0.1:8788/api/repos/listed     # {"paths":[…]} repos the operator added to the project lists by hand
curl -s http://127.0.0.1:8788/api/about            # how this Collie runs: {"rows":[{id,state,key,vars}]} — read-only, no secret
```

`/api/about` is what Settings → About shows: one row per part (`version`, `engine` hc or herdr 0.9,
`hc` reachable, `service` systemd/boot/linger, `frontDoor`, `push`, `copilot`, `lead`, `peers`), each
`ok` · `todo` · `down` · `off`. Secrets appear only as "configured", never as a value.

The project lists are the repos with cards plus those `listed` ones. The operator adds or takes one off
(`POST /api/repos/listed` with `{"path":"/abs/repo","listed":true|false}`) — it touches no card; leave it
to them unless asked.

Pipe through `jq` to keep the output small — `/api/cards` returns the whole
board and grows with it:

```bash
curl -s http://127.0.0.1:8788/api/cards | jq -r '.cards[] | "\(.status)\t\(.title)"'
```

`/api/cards?view=summary` is the same list, lighter: no `spec`, `acceptance` or `rawInput` (a
`specLine` — the spec's first line — and an `acceptanceCount` stand in), and of the `done` cards only
the 5 newest per repo plus those still tied to open work (an open phase, the parent or `dependsOn` of
an unfinished card). `counts` covers every done card: `delivered` (last 7 days), `doneByRepo`,
`doneByPhase`. Read one card's spec with `/api/cards/<id>`.

Every card, in both views and in `/api/cards/<id>`, carries `statusSince` (epoch ms): since when it is
in its current status — its last status change, else its creation. Derived from the journal, read-only.

What the bridge spends its CPU on, since it started — per route (method + path, ids as `:id`):
calls, cumulated / average / max handler time in ms, bytes sent, 304s; plus the background loop
as `engine poll` and `engine enrichSessionNames`, each `engine.onUpdate` subscriber as
`onUpdate <name>` (its synchronous part), the herdr event stream as `events stream` (decode),
`event <type>` (a count per type) and `events poke` (the polls it asked for, at most one a second).
Busiest first:

```bash
curl -s http://127.0.0.1:8788/api/diag/routes | jq -r '.routes[] | "\(.totalMs)ms\t\(.calls)\t\(.route)"' | head
```

### What is stuck — `GET /api/health`

One read for a health round, worst first, derived at read time (nothing stored): `lots` — every open
lot of every repo with its age, its last event and that event's age, its halted / orphaned / blocked
cards with the reason of their last `run.halted`, the last halt of the lot (`lastHalt`), and whether
an orchestrator is alive on its repo (`orchestrator`: `true` / `false`, `null` when Herdr is
unreachable); `stalls` — cards in `review` or `working` with no event for more than 45 min (`quietMs`);
`gates` — the last 24 h of gates that failed (`failed`) or could not give a verdict (`error`, a timeout);
`routes` — the five slowest routes since boot (`maxMs`, `avgMs`, from `/api/diag/routes`); `bridge` —
`uptimeMs` and `lastDisconnectAgoMs` (the last Herdr disconnect, `null` if none since boot).

```bash
curl -s http://127.0.0.1:8788/api/health | jq '{lots: [.lots[] | {name, repo, days: (.ageMs/86400000|floor), lastHalt, cards, orchestrator}], stalls, gates}'
```

An orchestrator starts its health round here instead of crossing `/api/runs`, each card, the logs
and `/api/diag/routes` by hand: a lot with `cards` and `orchestrator: false` is one nobody watches —
say it to the user.

## Create a card

```bash
curl -s -X POST http://127.0.0.1:8788/api/cards \
  -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" \
  -d '{
    "title": "Short imperative title",
    "spec": "What to do and why, in a couple of sentences.",
    "acceptance": ["one verifiable condition", "another"],
    "repoPath": "/home/user/git/project"
  }'
```

### Always send `x-collie-pane`

`$HERDR_PANE_ID` is in the environment of every herdr pane (`$HC_TERMINAL_ID` under herdr-core). Sending it is what marks the card
**agent** on the board — the same way the copilot's own cards are marked **auto** — and links it
back to the card this session is working in, so the user can tell "the agent decided to file this"
from "I dictated this". Without it the card is indistinguishable from one the user typed, which is
misleading rather than merely undocumented.

Send it on **every** `POST /api/cards`, including the ones you make on the user's explicit request:
the mark says who typed the request, and that was you either way.

Outside a herdr pane the variable is unset and the header goes empty — harmless, the board just
files the card unmarked.

Fields, all optional except `title`:

| field | meaning |
|---|---|
| `title` | **required**, the only thing shown on the board |
| `spec` | the brief the agent receives when the card is started |
| `acceptance` | array of strings, the done-conditions |
| `repoPath` | absolute path; **without it the card cannot be started later** |
| `baseRef` / `branch` | branch point and worktree branch name. Omit `baseRef` and the board fills in the repo's default branch (`origin/HEAD`, else `main`/`master`); send one only when the work really must fork from elsewhere — or when the repo has none of those, since the board then fills in nothing rather than guess |
| `agentKind` | `claude`, `codex`… — defaults to the board's setting |
| `parentId` | card id of a container — use it to group a batch |
| `dependsOn` | card id that must be `done` first (a gate, nothing auto-starts) |
| `status` | `backlog` (default), `ready`, `working`, `blocked`, `review`, `done`, `archived` |
| `category` | create-only: `explore` (a question, its output a conclusion) or `business` (writing, marketing, an offer — its deliverable a document or a page: no gate, no CI required, the lead judges the text, its recette reads « à relire ») |
| `rawInput` | **do not use from here** — see below |
| `assignee` | who the card is meant for, as a git identity (`user.email`) — an intention, not a right; also settable by PATCH, `null` clears it |

Any other key is refused, on `POST` and `PATCH` alike: `400 unknown field "description" — did you mean "spec"?` — nothing is written, fix the key and resend. A create with neither `spec` nor `rawInput` succeeds but answers `warnings: ["card has no spec: …"]`: the agent would start with only its title and acceptance.

Read-only, on a shared board (ADR 0048 §5): `createdBy` is the git `user.email` of the pair that created the card — derived by the bridge, never taken from a body (an agent's card too: `origin: agent`, `createdBy` = the machine's owner). `null` on an unshared repo and on cards older than the field. Both travel through the shared journal. `GET /api/cards` and `GET /api/cards/:id` also return `identities`: per shared repo, `{ me, people }` — this pair's `user.email` and every identity the repo knows (journal authors, creators, assignees); an unshared repo is absent. Each also carries `names`: `{ "<email>": { name, initials, email } }` for every email seen, aliases included — `email` is the person's main email — and `people` lists one main email per person. `me` stays this clone's raw `user.email`, which may be an alias: compare through `names[me].email`. `GET /api/cards` (both views) also returns `unread`: `{ "<card id>" | "repo:<path>": n }` — comments not written by this pair's person, past the last time a person (no `x-collie-pane`) read that thread here; local to this machine, never journaled. An agent's GET of a thread does not mark it read.

Naming the members — a versioned `.collie/people.toml` at the repo root, read from the **default branch's tree** (commit it; a working-copy edit is not read) when the board is shared and on every journal fetch (about once a minute, even one that brings nothing); a failed read keeps the last roster:

```toml
[[people]]
email = "ana@corp.com"          # the main email: the one `people` lists
name = "Ana Lima"
initials = "AL"                 # optional — else computed from the name
aliases = ["ana@home.net"]      # other git emails of the same person: merged into her
```

Absent file: nothing changes — every email is named by its local part (`ana@corp.com` → `ana`, `AN`). An entry without `email` is skipped; unparsable TOML counts as absent.

Each person can also name themselves in the app (Settings → « Mon profil »: name, initials, photo). That profile travels on the shared journal as a `profile.set` line only its own git identity can sign; an agent cannot write one. The file wins on the name and initials when it lists the person; otherwise the profile's apply, otherwise the local part. A member with a photo carries `photo` in `names` — a same-origin URL, `GET /api/people/photo?email=<email>&v=<version>`, serving a PNG, JPEG or WebP (never SVG, never an external image).

### `spec`, never `rawInput`

`rawInput` is the phone's braindump field: writing it fires the copilot, which
spends the user's API quota rewriting the text into a spec. Coming from a
conversation the text is already written — put it in `spec` and leave
`rawInput` unset.

### Batches

One `POST` per card, in a loop. When filing several findings at once, create a
container card first and pass its id as `parentId` on the rest, so the board
gets one row that expands rather than fifteen loose cards:

```bash
parent=$(curl -s -X POST http://127.0.0.1:8788/api/cards \
  -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" \
  -d '{"title":"Audit du 29/07 — 6 constats"}' | jq -r .card.id)
```

New cards land at the top of their column, so create them in reverse order if
the order on the board matters.

## Update / delete

```bash
curl -s -X PATCH http://127.0.0.1:8788/api/cards/<id> \
  -H 'content-type: application/json' -d '{"status":"ready"}'

curl -s -X DELETE http://127.0.0.1:8788/api/cards/<id>
```

### Manual tests — the « recette »

At the end of a card that changes something a person can see or do, write 1 to 5 steps the operator
can test by hand. Usage, not code: each step is ONE line (≤ 100 chars) — verb + where + what to
expect — in the user's words; never a route, a file name or a PR (the card already shows those).
`capability` is what the user can now DO, `usageGroup` the use it serves. A step may name a
deliverable of the card in `shot`. Purely internal work (tests, refactor, invisible fix): nothing.

```bash
curl -s -X PATCH http://127.0.0.1:8788/api/cards/<id> -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" -d '{
  "capability": "Lancer une carte sur dev depuis l’éditeur",
  "usageGroup": "Piloter une autre machine",
  "manualChecks": [{"text": "Choisir « dev » dans Environnement", "expected": "le chip dev apparaît", "shot": "dev.png"}]
}'
```

A step without `id` gets one from its text: rewording a step asks for a fresh verdict.

**The verdict is the operator's** — `POST /api/cards/<id>/checks/<stepId>` `{status: ok|ko|skip, note?,
followUp?}` is refused (403) to any `x-collie-pane`: an agent does not pass its own recette. `by` is
derived (the pair's git identity on a shared repo, else `operator`). `followUp: true` with a KO (the
note is optional) files the correction card — in the tested card's phase, linked back by `originCardId`
— or reuses the one still open for that card; the orchestrator sees it in « quoi de neuf » (`card.check`).
Steps and verdicts travel through the shared journal.

`POST /api/cards/<id>/checks/<stepId>/prepare` (operator only, 403 to a pane) — « Me préparer le test »:
the repo's orchestrator receives the step, its expected result and the card, and is asked to bring the
operator there (open the view, set the state up) and answer in its pane. 409 `no-session` without one.

`GET /api/recette?repo=<path>&since=<epoch ms or date>&all=1` — delivered cards (done/archived) that
have steps, newest first, grouped by `usageGroup`: `{groups:[{usage, entries:[{cardId, capability,
state: todo|ok|ko, fixCardId, deliveredAt, phaseId, phase, runId, lot, prUrl, project, steps:[{id, text, expected?,
shot?, verdict}]}]}]}`. `prUrl` is the card's PR, or its lot's for a one-PR lot; `project` (the repo's
name) is set only when no `repo` is given. Fully validated cards are left out unless `all=1`.

**Set aside** (« Mises de côté »): each entry also has `aside` (+ `asideBy: {aside, by, at, note?}`). An entry
delivered more than 30 days ago (per repo: `POST /api/repos/recette-aside {path, days}`, operator only;
`GET ?repo=`) with no verdict at all is aside by itself; the last explicit gesture wins over age. An aside
entry leaves the active queue and the « N à tester » count — never the list (`all=1`), and the page's
« Mises de côté » filter finds it. `POST /api/cards/<id>/recette-aside {aside: true|false, note?}` sets it aside
or puts it back. It is NOT a verdict: a pane (orchestrator, triage card) may call it, but then `note` (why) is
required; `by` (`agent <pane>`, the pair's identity or `operator`) is derived and audited (`card.recette_aside`).
An agent still gets 403 on `checks/<stepId>`.

**Triage** — when the recette has piled up, an agent (a triage card) proposes, the operator decides.
`PUT /api/recette/triage?repo=<path>` `{obsolete:[{cardId, stepId?, reason, replacedBy:[cardId…]}],
groups:[{usage, title, cardIds:[base, …]}]}` (full card ids of the repo; no `stepId` = the whole entry; a
card in one group at most, never both obsolete and grouped) files the proposal — nothing changes yet.
`GET` reads it back with `summary {obsolete, obsoleteSteps, groups, grouped}` and `applied`. `POST`
applies it and `DELETE` undoes it — both the operator's (403 to a pane): every obsolete step with no
verdict gets `skip` with the note « caduque — remplacée par « … » : reason », and each group reads in
`GET /api/recette` as ONE entry (its base's `cardId`, the group's `title`, `members`, every step with its
own `cardId`). Undo takes back the skips that still stand. Nothing is deleted.

### Run a card on another machine (ADR 0046 §4)

A card may carry `"environment": {"peer": "dev", "name": "dev-board"}` (create or PATCH; `null` = this
machine). Its start then goes to that paired peer, never here; diff and end go through it too.

```bash
curl -s "http://127.0.0.1:8788/api/repos/environments?repo=/home/user/git/project"
# {remote, environments:[{peer, name, agent, remote}], blocked:[{peer, reason}], unreachable:[{peer, error}]}
#   environments: usable ones whose origin is this repo's; blocked: a reached peer with none, and why
curl -s http://127.0.0.1:8788/api/cards/<id>/remote   # {environment, session, state} — reads the peer once
```

**Making a repo launchable from another machine** is the operator's, on the machine that runs the
agent (the peer), in that project's settings, *Run from another machine* — never by an agent (those routes refuse an agent pane), never
by editing `node.toml` (a hand edit is still taken without a restart). Tell the user the steps when
`blocked` names a `reason`:

1. Pair both machines (code from that peer's Settings → Peers). A new peer may launch **nothing**.
2. `no-environment` / `origin-mismatch` — on the peer, the repo's settings: *Offer this repo to the
   other machines* (same `origin` as here; clone it there and add it to its projects first), an agent.
3. `launch-not-granted` — same section, tick *Allow launching from <this machine>*. That
   grant is the only consent asked (ADR 0051): the repo's autonomy there is not needed and not
   touched. Claude Code's « trust this folder » is pre-accepted for each checkout a peer launches,
   so it never blocks a remote start.

A retried start reuses the card's checkout on the peer (and keeps an agent already in it).

## What a card consumed (« Consommé »)

```bash
curl -s http://127.0.0.1:8788/api/cards/<id>/cost
# → {tokens:{input,output,cacheWrite,cacheRead}, byModel:[{model,label,tokens}], sessions, counted, known, partial}
```

Per lot, phase or project — `GET /api/cost?repo=<path>[&runId=<lot>|&phaseId=<phase>][&period=week|all]` (`all` by default):

```bash
curl -s "http://127.0.0.1:8788/api/cost?repo=/path/to/repo&period=week"
# → {known, tokens, byModel, cards, unknownCards, orchestrator, voice, period}
```

`voice` (project scope only, else null): `{activeSeconds, pausedSeconds, usd}` of its live calls, `usd`
estimated from OpenAI's per-minute rates; null when there was none.

`unknownCards` = cards with a session but no figure (a non-Claude agent): counted apart, never as 0; `known:false` = nothing known at all. The project figure also holds its orchestrator (live-only since the bridge started, so `period=all` only; `orchestrator` shows its share). The lead and the copilot serve every repo: they are counted once, as « Consommation du board », on Settings → About (`GET /api/about`, row `cost`).
Sum over **all** the card's sessions (rounds, flow roles, relances). `known:false` means unknown — an
agent whose transcript is not verified (`context = true` in `adapters/agents.toml`), or nothing read
yet — never 0. `partial:true` (`counted` < `sessions`): some sessions have no figure, the total is a floor. A monitor only; nothing is capped.

## Publish a deliverable on a card (« Publier un livrable »)

What you made for a card — an image, a PDF, a spreadsheet, a report — is lost with your session
unless you publish it. The bridge keeps it under the card, after the worktree is merged and gone
(ADR 0045).

**When:** every render the operator will want to see — an image, an animation exported as
GIF/WebP/MP4, a screenshot, a report, a spreadsheet. Publish it as soon as it exists, not at the end.

**With the MCP server** (`collie-board`): `publish_file {path}` — it reads the file on your disk and
sends it to the card your pane works on (`cardId`/`name` optional). `list_deliverables {cardId |
repoPath}` and `read_deliverable {cardId, name}` read them back (an image comes back as an image).

**Without MCP**, the same with curl. Send the **bytes**, never a path; send `x-collie-pane` so it is
marked as yours. Your card id is the `cardId` of your pane in `GET /api/snapshot`.

```bash
H=(-H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}")
curl -s -X POST "http://127.0.0.1:8788/api/cards/<id>/deliverables?name=chart.png" "${H[@]}" \
  --data-binary @chart.png                     # → {name, size, mime}; a taken name gets "-2"
curl -s http://127.0.0.1:8788/api/cards/<id>/deliverables          # [{name, size, mime, publishedAt, by}]
curl -s http://127.0.0.1:8788/api/cards/<id>/deliverables/<name>   # the file
curl -s -X DELETE http://127.0.0.1:8788/api/cards/<id>/deliverables/<name>
```

25 MB max. No SVG (415) — publish a PNG. Images, Markdown, HTML (scrubbed, sandboxed) and PDF
render in the app; anything else downloads as an attachment.

## Comment on a card

Each card has a thread, shown on its page. On a shared repo it travels with the board's journal
(ADR 0048), so the other people on the repo read it after their next sync — **expect ~1 min**:
this pair pushes within ~10 s of the write, each colleague's board fetches about once a minute. Not a
chat channel: don't wait on a colleague's answer in a tight loop. The author is derived,
never sent: this machine's git identity, marked `agent` (or `orchestrator`) when `x-collie-pane`
is set — send it, or your comment reads as the operator's. `@name` in the text is a mention: resolved on `.collie/people.toml` (first name, name, initials, email) to the member's email in `mentions`, it pushes a note to that colleague's board until they open the card.

```bash
curl -s -X POST http://127.0.0.1:8788/api/cards/<id>/comments -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" -d '{"text":"Blocked on @alice review"}'
curl -s http://127.0.0.1:8788/api/cards/<id>/comments   # {comments:[{id, ts, by, as, text, mentions}]}, oldest first
```

`as` is `person`, `agent` or `orchestrator`. 4000 characters max; an empty text is a 400.
On a shared repo both GET and POST also return `sync: {syncedAt, retrying, pending}` — the last fetch
or push that got through (epoch ms, `null` before the first), whether the last one failed (the next
sync retries), and the `ts` of the thread's lines not pushed yet. Absent on an unshared repo. The
project thread below returns it too.

`@agent` wakes the card's agent: the board running it types a short notice
(`[fil] X t'a mentionné — lis le fil : GET …/comments`) once the agent is at rest and the card is not
in hand; with no agent running, the notice rides the next start's prompt. Read the thread and answer
in it (POST above, with `x-collie-pane`). Loop guard: two `@agent` from agents in a row on one card
need a person's comment between them — and a POST with no `Origin` (curl, a script) is not a person there.

**With the MCP server**: `comment_card {cardId, text}` and `read_thread {cardId}` — the same routes,
your pane relayed, so an agent's or the orchestrator's comment is marked as such.

### The project's thread

The same thread, on the repo rather than one card: the « Discussion » tab of the board, or the bubble in the
project's header. On a shared repo it travels as `project.comment` lines of the journal; unshared, it
stays on this machine. Same author rule, same `@name` mentions (the note retracts when the colleague
opens the project's thread). A card cited by its link `/card/<id>` or its exact title shows as a link.

```bash
curl -s -X POST "http://127.0.0.1:8788/api/project/comments?repo=/abs/path/to/repo" -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" -d '{"text":"@bob the lot is ready, see /card/<id>"}'
curl -s "http://127.0.0.1:8788/api/project/comments?repo=/abs/path/to/repo"   # {comments:[…]}, as above
```

`repo` must be an absolute path (400 otherwise).

`@orchestrateur` there wakes the repo's live orchestrator the same way as `@agent` on a card
(`[fil projet] X t'a mentionné — lis le fil : GET …/project/comments?repo=…`), once it is at rest;
with none running, the notice rides its next start's prompt. Same loop guard.

**With the MCP server**: `comment_project {repoPath, text}` and `read_project_thread {repoPath}` — the
same routes, your pane relayed, so an agent's or the orchestrator's message is marked as such.

**When to write in the project's thread** — what concerns the project, not one card: a decision that
spans several cards, a blocker of the lot, a question for the team. A card's own fact goes on that
card's thread. Not the bilan of a finished lot: that goes to the operator, not the thread. Read the
thread first; the rules below (no chatter, one message per fact) apply here too.

**When to comment** — what a person or a colleague must read on the card itself: a decision taken
and why, a blocker, a question only someone else can answer, a hand-off. **When to mention** —
`@prénom` (a person, by their first name or handle) or `@agent` when you need *them* to act or
answer; never to inform. **Don't chatter**: no step-by-step progress, no « done » (finishing says
it), nothing the journal or the bilan already records. One comment per fact; read the thread first.

## Notify the user's phone

From any herdr agent pane — started from a card or by hand — you can tell the
operator something in your own words. A `question` or a `done` goes to their
phone; a plain `note` (progress) goes to the app's bell and never rings:

```bash
curl -s -X POST http://127.0.0.1:8788/api/board/notify \
  -H 'content-type: application/json' \
  -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" \
  -d '{"message":"Tests pass, starting the migration"}'
```

| field | meaning |
|---|---|
| `message` | **required**, the body (one line, ~140 chars shown) — write it in the user's language; the title is `<repo> · question` (or `done`, `note`) |
| `kind` | `note` (default — asks nothing: bell only, never rings), `question` (you are waiting on them), `done` (a report: it leaves the phone when the next alert arrives). From the repo's orchestrator, `done` is filed as a `note`: the board pushes the end of a lot itself |
| `persistent` | `question`/`done` only. `false` (default): gone from the phone after 10 min. `true`: stays until the user reads it |

```bash
curl -s -X POST http://127.0.0.1:8788/api/board/notify \
  -H 'content-type: application/json' -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}" \
  -d '{"message":"Deployed to staging — check the login page","kind":"done","persistent":true}'
```

- A `question`/`done` is withdrawn once read (or dismissed) in the app's bell, or
  when your pane closes. The bell keeps every note.
- It is sent after a ~30 s debounce (several notes inside it: only the last goes
  out); a newer note from your pane replaces the older one.
- `persistent` for something the user must not miss (a result, a decision to
  make).
- Going `done`/`blocked` already notifies on its own — don't duplicate it.
- `404` = no herdr agent in that pane (header wrong or not in herdr).
- Don't send one per step: a milestone, or something the user must see.

## Organise a repo's documentation

When asked to set up or tidy a project's docs, follow
[`docs/conventions/DOC_CONVENTION.md`](../../docs/conventions/DOC_CONVENTION.md) (in the Collie Board
repo): a common base (`docs/README.md` index, short `AGENTS.md`, ADRs, plan by phase, statuses ✅🟡❓)
plus one "what we build" module (game · product · tool · infra). Ask its §3 questions to pick the
module; on an existing repo **propose a mapping, move nothing yourself**, migrate by PR. Its
`json doc-paths` block is the machine-readable path list.

Read a repo's docs as they stand on its default branch (from git's tree — never the working copy).
Any project the board knows (`GET /api/repos`, hidden ones included) can be read this way, read-only —
another repo's too; a path the board does not know is refused **403**. With the MCP server:
`read_project_docs {repoPath}` lists them by rubric then the decisions, `read_project_docs {repoPath, path}`
reads one file. To change a doc, never write it from the board: the operator's « Demander une modif »
files a card (the file + what to change) and the agent that takes it opens the PR.
- `GET /api/docs?repo=<path>` — `{ ref, rubrics:[{id,label,docs:[{path,title,size}]}], other, decisions }`:
  every `.md` classed by those rubrics (`other` = outside the convention), and `decisions` = the ADRs
  (`kind:"adr"`, status and date read in the file) merged with the roadmap's (`kind:"roadmap"`), newest first.
  `bilan` = the gaps to the convention, one `{code,…}` each (`missing`, `noModule`, `agentsLong`,
  `agentsMany`, `decisionsTwice`, `tooBig`, `noStatus`); empty when the docs follow it. Its « Mettre la
  doc aux normes » files a card: the agent asks first (an open decision with the card's `cardId`), then
  proposes a mapping by PR — nothing moved or deleted outside one.
- `GET /api/docs/file?repo=<path>&path=<repo-relative .md>` — `{ path, text, truncated }`; 404 when absent.
- `GET /api/docs/search?repo=<path>&q=<text>` — `{ paths }` whose text contains `q` (case-insensitive).
- `GET /api/docs/pages?repo=<path>` — `{ ref, pages:[{name,size}] }`: the custom pages (below).
- `GET /api/docs/page?repo=<path>&name=<name>` — that page's HTML, scrubbed, under its own sandbox CSP.
- `GET /api/docs/page-tabs?repo=<path>` — `{ ref, pages:[{name,size}], deliverables:[{cardId,cardTitle,name,size}], tabs, showcase }`:
  every HTML page of the project — its custom pages and the `.html` deliverables of its cards — and
  `tabs`, the keys of the ones the operator shows as tabs (a page's `name`, or `<cardId>/<file>`).
  `PUT` with `{repo, key, on}` ticks or unticks one; it is the **operator's** setting, refused (403) to an
  agent pane. Nothing is a tab until it is ticked. `showcase` is the one tab shown **at the head of the
  Project page** (same inert frame, a link opens its tab full screen), or `null`; `PUT` with
  `{repo, showcase: <key>|null}` sets or removes it — one per project, only a ticked tab, operator only.
  Unticking that tab removes the showcase too.

### A custom project page

When a project needs a page nothing generic covers (a marketing plan, an art direction), write
**`docs/pages/<name>.html`** and merge it to the default branch: it is then listed in Documents › Pages, where
the operator can tick « En onglet » to show it as a tab `<name>`, then « En vitrine » to show it at the head of the
Project page — the way to make a non-code project (a plan, an offer) open on its page. `<name>` is letters, digits, `-` and `_` only (no dot, no sub-folder). The page is shown
**inert** in a sandboxed iframe (ADR 0053): **no script** (stripped, and would not run), no form, no
network — no external stylesheet, font or image, no fetch. So it must be self-contained: CSS in a
`<style>`, images as `data:` URIs or inline `<svg>`. Minimal template:

```html
<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plan marketing</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; padding: 16px; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.5rem; margin: 0 0 .5rem; }
  @media (prefers-color-scheme: dark) { body { color: #eee; background: #111; } }
</style>
</head>
<body>
  <h1>Plan marketing</h1>
  <p>…</p>
</body>
</html>
```

## Plan a project: phases, lots, roadmap

A project is one repo: **roadmap → phase → lot → card**. You prepare all of it; launching a lot is the
user's tap **unless** an objective is active or the user turned autonomy on (below). Always send
`x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}`: the bridge is the guard — it checks those settings and
refuses (`403`) a launch they do not allow, with the reason in the body. When the user asked you for a
gesture the bridge refuses, tell them that reason and the setting that would allow it, not « tap here ».

The project tab's **orchestrator** is this same skill running in a pane the user starts
(`POST /api/orchestrator {"repoPath"}` from the tab's "Démarrer l'orchestrateur"; `GET
/api/orchestrator?repo=` says whether it lives). You do not start it yourself — it spends the
user's quota — and its pane id is what `$HERDR_PANE_ID` carries when it plans.

The **help agent** (« Aide ») is the other agent the user starts: `POST /api/help` (refused to an agent
pane) from the header's « ⋯ » or the top of Settings; `GET /api/help` says whether it lives. It answers
usage questions from `docs/usage/guide/`, in the install folder; it stops itself after 30 min without an
exchange. It acts on nothing — no setting, no key, no lot, no card, no file (ADR 0066).

- **Roadmap** — intents, not cards: a `vision` and ordered `items`
  (`name`, `goal`, `status`: `planned` | `active` | `done` | `dropped` | `later`). Turn an item into a
  phase only when the user gets to it; do not file forty cards ahead. `later` is the far horizon: an
  idea or a proposal you have not planned yet, with an optional `direction` (free text, « Ouvrir le
  projet ») the Roadmap page groups them by — put your unplanned proposals there, not in `planned`. A
  `planned` item may say what it waits on in `condition` (« la sortie de herdr 0.9 »). Both ≤ 200 chars.
- **Phase** — groups a repo's cards (not a container). Its progress is derived.
- **Lot** — a *planned run*: a named, ordered set of one repo's cards inside a phase. It drives
  nothing until the user launches it.
  A lot given a `phaseId` (on `POST /api/runs` or `PATCH /api/runs/<id>`) files each of its cards
  that has **no** phase in that phase — the Projet page counts cards by their own phase. A card
  already in another phase is never moved: it stays, and the answer's `warning` names it.
  Set `maxParallel` (1 to 16, or null for the board's own cap) when you plan it: **1 is sequential**.
  Decide it from the cards — ones that touch the same files, or build on each other's output, get 1
  (or a `dependsOn` chain); independent ones can run side by side. Patchable while the lot is planned.
  **Name the files in each spec** (`bridge/lot.ts`, `web/src/…`): the board compares them. When two
  cards that may run together (lot not at 1, not chained) cite the same file, `POST /api/runs`
  answers with `overlaps: [{cardIds:[a,b], files}]` and a `warning` sentence, and the lot shows it
  (`overlaps` on `GET /api/runs?repo=` too). Nothing is blocked — act on it: PATCH the second card
  `{"dependsOn":"<a>"}`, or the lot `{"maxParallel":1}`. A spec that names no file is never flagged.
  Set `integration` (`"card"`, the default, or `"lot"`) too: with `"lot"` the cards fork from a shared
  lot branch, fold into it locally once the lead accepts them, and the lot opens **one PR** for all of
  them — one CI instead of one per card. Pick it when CI is billed or the cards belong together; keep
  `"card"` for independent changes. Patchable while the lot is planned
  (`curl -X PATCH $B/api/runs/<id> -d '{"integration":"lot"}'`). `GET /api/cards/<id>/pr` of such a
  card answers with the lot's PR.

```bash
B=http://127.0.0.1:8788; H=(-H 'content-type: application/json' -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}")

# roadmap: read it first, write it back with the revision you read (0 when there is none).
curl -s "$B/api/roadmap?repo=/abs/repo"                       # {roadmap:{vision,items,revision}}
curl -s -X PUT "$B/api/roadmap" "${H[@]}" -d '{"repoPath":"/abs/repo","revision":0,
  "vision":"One paragraph.","items":[{"name":"Foundations","goal":"…","status":"active"}]}'
#   409 {kind:"revision",current:N} = someone wrote in between: re-read, merge, retry.
curl -s "$B/api/roadmap?repo=/abs/repo&format=md"             # Markdown, for the user's repo

# phases
curl -s -X POST "$B/api/phases" "${H[@]}" -d '{"repoPath":"/abs/repo","name":"Foundations","goal":"…","roadmapItemId":"<item id>"}'
curl -s "$B/api/phases?repo=/abs/repo"
curl -s "$B/api/phases"                                        # every repo's phases at once (each has its repoPath)
curl -s -X PATCH "$B/api/phases/<id>" "${H[@]}" -d '{"name":"…","goal":"…","position":0}'
curl -s -X DELETE "$B/api/phases/<id>" "${H[@]}"              # only an EMPTY phase (no card, no lot) — 409 otherwise

# put a card in a phase (at creation, or later)
curl -s -X PATCH "$B/api/cards/<id>" "${H[@]}" -d '{"phaseId":"<phase id>"}'

# lots: a PLANNED run. `foldInCap` is required (0 = the lead folds nothing in).
curl -s -X POST "$B/api/runs" "${H[@]}" -d '{"planned":true,"cardIds":["<id>","<id>"],"foldInCap":2,
  "phaseId":"<phase id>","name":"Lot 1","position":0}'
curl -s "$B/api/runs?repo=/abs/repo"                          # lots and runs, with cardIds, finished, finishedAt, done/blocked counts, prUrl (one-PR lot); no ?repo = every repo
curl -s -X PATCH "$B/api/runs/<id>" "${H[@]}" -d '{"name":"…","position":1,"cardIds":["<id>"]}'  # planned only
curl -s -X DELETE "$B/api/runs/<id>" "${H[@]}"                # planned only; releases the cards
```

A card sits in at most one lot (`409` otherwise). Order lots by `position`, cards inside a lot
by `dependsOn`. **State lives in the board, not in this conversation**: when you start, read the
roadmap, `/api/phases` and `/api/runs` rather than relying on what you remember. Tell the user
what you prepared and let them launch it.

**The end of a lot is pushed by the board** — merged PRs, cards left blocked and why, manual tests
to run: at once if a card is blocked, else one grouped point once no lot runs on the repo. As
orchestrator, send no `done` notification for it; push only your questions (`kind: "question"`).
Your bilan stays in the conversation.

**At the end of a lot, keep the recette** (the board's end-of-lot message reminds you): before the
bilan, re-read the [manual tests](#manual-tests--the--recette-) of the cards it merged and PATCH them
into shape — concrete (where to tap, what to expect), short, steps that are done together merged into
one; a card that is purely internal gets none (`"manualChecks": []`). Then cite « N à tester » in the
bilan (N = the `todo` entries of `GET /api/recette?repo=<repo>`). Their verdict stays the operator's.

**What each card came to** is in `GET /api/cards/<id>` → `reportEvents` (oldest first, uncapped):
`run.report` = a worker's bilan as the lead read it, `{runId, round, text, issue}` — `issue` is
`coded | present | partial | none`, or null when the bilan opened with no `Issue :` line; then
`run.decision` (`finished` / `prompt` + `reason`) and `run.halted` (`reason`) — the lead's answer.
`sessions[].handoffMd` is the end-of-session report. Cite them in the lot's bilan: an empty diff with
`issue: "present"` is « déjà présent », not a failure.

## Watch and answer the herd

An agent stuck on a question, or a PR that no longer merges, is yours to look at — and to unblock.

```bash
B=http://127.0.0.1:8788
curl -s "$B/api/snapshot"                     # every agent: paneId, status (blocked = waiting on someone), cwd
curl -s "$B/api/pane/<paneId>"                # that pane's recent output — read it before you answer
curl -s -X POST "$B/api/pane/<paneId>/reply" -H 'content-type: application/json' \
  -d '{"text":"yes, go ahead"}'               # types the text and submits it (`"submit":false` only types)
curl -s "$B/api/board/prs"                    # the cards whose PR is still open (journal only, free)
#   ?check=1 reads GitHub (one `gh pr list` per repo, shared for 15 s): adds `others` (open PRs on no
#   card — the board's docs(plan)), `merged` (10 latest) and `checkedAt`; journals the PRs that are over.
#   POST /api/board/prs/merge|close {"repo","number","mode"?:"squash|merge|rebase"} is the operator's tap on the Open PRs screen — refused (403) to an x-collie-pane. GET /api/board/prs/<n>?repo= carries `modes` (what the repo allows, default first) and `blocker` (draft|conflict|red|pending|review|null).
curl -s "$B/api/board/prs/<number>?repo=<path>"  # one open PR's sheet: title, body, author, base/head, linked card, files, capped diff (read-only; repo must be known)
#   The sheet's `checks`: [{name, state success|failure|pending|skipped|cancelled, startedAt, completedAt, url, runId}].
#   `behind` (true = behind its base without a conflict) — POST /api/board/prs/<number>/update-branch {"repo","mode"?:"rebase"} runs `gh pr update-branch` (by merge; rebase only if the repo allows it) — the operator's tap, 403 to any pane.
#   `card.status` — the carrying card's column. POST /api/board/prs/<number>/resolve {"repo"} hands a conflicted PR to an agent: the PR's card (its live agent, else relaunched on its branch), or a new card "Résoudre le conflit de la PR #n" filed ON the PR's own branch and started — the agent merges the base and pushes that same branch. The operator's tap, 403 to any pane; 409 if the PR is not open or not conflicting.
#   POST /api/board/prs/<number>/rerun {"repo","runId"} re-runs a run's failed jobs — the operator's tap, 403 to any pane.
curl -s "$B/api/cards/<id>/pr"                # one card's PR: state, mergeable, conflicting (asks GitHub)
#   GET /api/cards/<id> carries `card.prUrl` (its PR, from the journal; null = none). With one, finish_card
#   mode "merge" merges that PR on GitHub — never the local branch.
curl -s "$B/api/board/pins"                   # what the user pinned to the sidebar: [{session|repoPath|cardId, name}]
curl -s -X POST "$B/api/board/pins" -H 'content-type: application/json' \
  -d '{"session":"<agentSessionId>","name":"chat infra","pinned":true}'   # pin (false = unpin; ask first)
#   exactly one target per pin: "session" (agentSessionId), "repoPath" (a project) or "cardId" (a card;
#   GET adds its live "status", null once the card is gone)
```

The agents of the paired peers (other machines this one drives) are one more herd, read every ~5 s
and never stored. A pane there is named by its peer; reading, answering and keys go through this
bridge, never to the peer directly:

```bash
curl -s "$B/api/herd"                         # {peers:[{peer, state, error, agents, shellPanes, at}]}
#   state: connected | disconnected (unreachable, refused, or its herdr down — that peer only) | pending
#   each pane carries `peer`; its paneId is the peer's own
curl -s "$B/api/herd/<peer>/pane/<paneId>"    # that remote pane's recent output
curl -s "$B/api/herd/<peer>/pane/<paneId>/history?limit=40"  # its conversation, same params and
#   answer as the local /api/pane/<id>/history; 502 with {ok:false,error} when the peer is unreachable
curl -s -X POST "$B/api/herd/<peer>/pane/<paneId>/reply" -H 'content-type: application/json' \
  -d '{"text":"yes, go ahead"}'               # same body as the local reply
curl -s -X POST "$B/api/herd/<peer>/pane/<paneId>/keys" -H 'content-type: application/json' \
  -d '{"keys":["Enter"]}'                     # same key grammar as the local keys
```

- Answer a pane only for what the user already decided or what is plainly safe (a "continue", a
  fact in the roadmap). A real choice is theirs: put it to them first.
- Never type into your own pane, and never `reply` to something that is not an agent waiting.
- Tell the user what you answered, with a link: `[title](/pane/<paneId>)`.

```bash
curl -s "$B/api/tidy?idleHours=2"             # « Ménage »: panes that no longer serve, by reason
#   card-done | agent-done | idle (≥ idleHours, no card in progress) | shell — each with `since`.
#   Never proposed: orchestrators, the board's lead/copilot, working/blocked agents, a running lot's cards.
```

`POST /api/tidy/close` (`{"paneIds":[…],"idleHours":2}`) closes the ones still proposed — the
operator's gesture only: it answers 403 to any call carrying `x-collie-pane`. Point the user at the
« Ménage » sheet of the agent list instead.

## What to confirm with the user first

These spend quota or drive a real terminal. Never fire one unasked:

- `POST /api/cards/<id>/start` — cuts a git worktree, opens a herdr workspace and
  launches an agent on the card. On a card whose agent is gone (pane lost or left a bare shell after a
  reboot) it relaunches in the same worktree and branch, with `claude --resume` when the last
  conversation's transcript is still on disk.
  On a **shared** repo it first pushes the card's claim (ADR 0048 §7): `409 {kind:"claimed"}` when
  another pair holds it (`error` says who and since when), or when offline and the card is not
  assigned to you. Taking a card back (`POST /api/cards/<id>/claim`) is the operator's gesture — refused to a pane.
  **Never start a card assigned to someone else** (`assignee` ≠ you): the bridge refuses your pane `403`.
- `POST /api/cards/<id>/prompt` (`{"text":"…"}`) — types into that agent's pane.
  **`409 {kind:"held"}` — « en main par l'opérateur »** (ADR 0058): the user is talking to that worker
  (the card carries `held`). **Wait. Do not work around it** — no typing into its pane another way, no
  filing or closing the card. It ends when the user gives it back, or by itself after 2 h without a
  message from them; then ask again. `POST`/`DELETE /api/cards/<id>/hold` (take / give back to the lead)
  are the user's own gestures — `403` to any pane.
  Only a request from the app (it carries `Origin`) counts as the user: your curl without
  `x-collie-pane` is still you, an agent — refused `409` on a held card, never taking it.
- `POST /api/cards/<id>/next-step` — hands a landed card (outside a run) to the next role of its flow; the user's tap, or yours when they asked for it.
- `POST /api/cards/<id>/reformulate` — hands the card to the copilot.
- `POST /api/cards/<id>/handoff`, `DELETE` on a card that has work in it.
- `DELETE /api/cards/<id>/remote` — ends a card's session on its peer (closes the pane there). A card filed done or archived has it ended for it, once its pane there stops working.
- `POST /api/cards/<id>/detach` — the user's « Détacher l'agent »: ends the card's session here and on its peer, terminal left open, so Start launches again. `403` to any pane.
### Roadmap, decisions, memory (ADR 0023)

The roadmap is a **document you write with the user**, not three lines. When it is empty, run a real
brainstorm: one theme at a time (vision, audience, loop, constraints, risks, order of phases), restate,
get a yes. The brainstorm itself is the phase « Cadrage » (a roadmap item `active`, and NO board phase — it files no card);
mark it `done` when the user validates the plan. Cut ONLY the next phase into lots and cards.

```bash
# items carry a long form: objective, end-of-phase demo, risk, why here (Markdown, ≤ 20000 chars)
curl -s -X PUT "$B/api/roadmap" "${H[@]}" -d '{"repoPath":"<repo>","revision":<read>,"vision":"…",
  "items":[{"id":"p0","name":"Cadrage","status":"active","goal":"…","detail":"## Démo\n…"},
  {"name":"Plugins tiers","status":"later","direction":"Ouvrir le projet"}]}'
# write EACH decision the moment it is taken; reuse its id to settle an open question
curl -s -X POST "$B/api/roadmap/decision" "${H[@]}" -d '{"repoPath":"<repo>","text":"Équipes de 16","status":"decided","itemId":"p0"}'
#   status: decided (✅) | leaning (🟡) | open (❓)
#   domain (optional): product (product/business) | technical — absent reads as technical. A
#   decision restated without it keeps the one it had.
# a question about ONE card: add its cardId (same repo). While open, that card shows « L'orchestrateur
# attend ta décision », which opens your conversation; it goes when the decision is leaning or decided.
# Link the card in the question you ask, `[titre](<base>/card/<id>)`. No extra notification.
curl -s -X POST "$B/api/roadmap/decision" "${H[@]}" -d '{"repoPath":"<repo>","text":"SQLite ou Postgres ?","status":"open","cardId":"<card>"}'
# your memory: one short note (≤ 4000 chars) to your next self — update it at every milestone
curl -s "$B/api/orchestrator/memory?repo=<repo>" "${H[@]}"
curl -s -X PUT "$B/api/orchestrator/memory" "${H[@]}" -d '{"repoPath":"<repo>","note":"où on en est · écarté · prochaine question"}'
# exports the user commits into the repo (you never write there)
curl -s "$B/api/roadmap?repo=<repo>&format=md"      # the detailed roadmap
curl -s "$B/api/roadmap?repo=<repo>&format=steps"   # step by step — rendered from phases, lots, cards
```

The user hands you over (`/api/orchestrator/renew`) when your context fills: the route refuses your own
pane header. Write your note when asked.

### What moved without you — at the start of each turn

The user creates and edits cards, settles decisions, launches or deletes lots, merges PRs by hand — none
of it reaches your conversation. `GET /api/orchestrator/since?since=<ts>` lists it: the repo's audited
gestures (yours, i.e. your pane's, left out) and the PRs merged or closed — plus a remote card stopped with no PR (`card.remote_idle`) and what retracts it (`card.remote_idle_cleared`, `card.remote_ended`), and a lot's card halted (`run.halted`, with its `reason`) or resumed (`run.resumed`) — newer than `since` (ms epoch).
It answers only the orchestrator's own pane (`204` for any other) and derives the repo from it.

A few of the user's gestures do not wait for your next turn: the bridge types them into your pane at once
(queued if you are working), one message per repo — a lot launched or resumed, the objective set,
started, edited, paused, resumed, abandoned, validated or deleted, a recette KO with its follow-up card,
the autonomy changed. Never your own gesture. Answer the user with ONE line (« Lot X lancé, je suis ») and
relaunch nothing; everything else (cards, phases, lots, roadmap) stays in this list.

```bash
curl -s "$B/api/orchestrator/since?since=<cursor>" "${H[@]}"   # {cursor, count, summary}
#   no `since` yet: {cursor: now, count: 0} — keep `cursor`, send it next time.
```

- **Claude Code** — a `UserPromptSubmit` hook injects `summary` at the top of each turn: nothing when
  nothing moved, never an interruption, silent in every pane that is not an orchestrator. Install it
  once in `~/.claude/settings.json` (needs `bun` — the same hook on Linux, macOS and Windows; the
  cursor sits in `~/.local/state/collie-board/since-<pane>`, `:` turned into `_`):

  ```json
  { "hooks": { "UserPromptSubmit": [ { "hooks": [
      { "type": "command", "command": "bun ~/.claude/skills/collie-board/since-hook.ts" } ] } ] } }
  ```

  A turn that starts with « Depuis ton dernier tour… » is that hook: read it as the board's word.
- **Without hooks** (another agent) — make the call yourself as the first thing of each turn where the
  user speaks, keep the returned `cursor` for the next one, and say nothing of it when `count` is 0.

### A message that starts with `[vocal]` — answer by voice (ADR 0067)

Whether you are an orchestrator or a card's agent (or any other): the user is on a live call from their
phone, from your view. A voice (OpenAI GPT-Live) talks with them and hands you every question about
the project, your work, or action to take. The bridge types it into your pane as
`[vocal] <what they said> — Réponds aussi à voix haute … curl …` (a speech transcript: expect missing
punctuation and misheard words). The line carries its own reply command.
Do the work as usual, then answer **through the route, not only in your pane** — the voice reads it out:

```bash
curl -s -X POST "$B/api/voice/reply" "${H[@]}" -H 'content-type: application/json' \
  -d '{"say":"Deux cartes sont mergées, la troisième attend ta relecture.","thinking":"lot « Dictée » : 2 mergées, 1 en revue"}'
```

- `say` (required): what the voice says. **Spoken French, 1 to 3 short sentences** — no id, no path, no
  code, no markdown, no list. Say what is done, what blocks, what you need from them. ≤ 2000 chars.
- `thinking` (optional): quiet facts the voice may use if asked a follow-up; not read out. Sent **alone**
  (no `say`) it is progress: the answer stays owed and the voice may mention it while waiting.
- A turn that ends (idle or done) with no `say` is not silence: the bridge takes your last message from the
  pane, cleans it and has the voice sum it up. A fallback — answer through the route.
- A long job: send a first `say` at once (« Je lance le lot, je te dis quand c'est fini »), then another
  when it ends — the call may be over by then; that is fine.
- Any live agent pane answers for itself — a card's agent the same way as an orchestrator: short spoken
  answer, no id, no code. Your `x-collie-pane` says whose call it is (403 without a live agent pane). The user's
  confirmations still hold: an irreversible gesture asked by voice is confirmed by voice first.

The rest is the phone's plumbing, not yours: `POST /api/voice/preview` `{kind: "live" | "tts", voice}` →
`audio/pcm;rate=24000`, the « Écouter » button of Settings → Dictation (a fixed French sentence, generated once
per voice with the operator's key, then served from `voice-previews/` in the state dir; 400 unknown voice, 503
without a key, 502 when OpenAI fails); `POST /api/voice/session` `{repo, sdp}` (the orchestrator) or
`{pane, sdp}` (that agent) relays the phone's
WebRTC offer to `/v1/live/sessions` with the OpenAI key and returns `{sdp, call}` (503 without a key —
it never leaves the bridge; 429 once the day's cap of call minutes is spent); the session goes on
standby after 20 s of silence, and the bridge hangs it up after 5 min of standby or at the cap;
`POST /api/voice/hangup` `{call}` ends one; `POST /api/voice/ask` `{repo | pane, text, talk?, confirm?, ending?, answer?}` (`confirm`: the phone's yes to « Je raccroche ? »; `ending`: the phone asks whether these words end the call; both type nothing. `answer`: the words said since that question) types the `[vocal]` line (409 without an orchestrator, or for a
gone or blocked agent; answers `waiting` while a reply is owed, and a bare nudge — « et alors ? » — is then not retyped), unless the request is about the voice itself (its personality, its memory): then the bridge files it and answers `{say, thinking}`, and you hear nothing of it;
`GET /api/voice/persona` → `{persona: {name, speech, answers, more}, memory, drawers: [{name, text}], limits}` — who the voice is and what it
remembers, for the whole install; `POST` takes `{persona? | null, memory?, drawer?: {name, text}}` (empty text deletes the drawer; 400 past a cap:
memory 1000 characters, drawer 2000) — the operator's, **403 to any pane**. It keeps how to talk with them, not the project's memory: that is yours;
`GET /api/voice/replies?repo=<repo>|pane=<pane>&after=<seq>[&call=<id>]` hands your answers to the phone, from memory
only (`ended`: why the bridge hung that call up).

### Buttons in your messages — orchestrator only (ADR 0042)

When a question settles in one gesture (yes/no, merge this card, launch that lot), **end the message
with its buttons**: a fenced block tagged `collie-buttons` holding a JSON array. The board's
orchestrator panel turns it into buttons; anywhere else (another agent's output, a user turn) it stays
code.

````
```collie-buttons
[{ "label": "Oui, fusionne", "tone": "primary", "action": "finish_card", "args": { "cardId": "<card>", "mode": "merge" } },
 { "label": "Non", "tone": "neutral", "action": "say", "args": { "text": "non" } }]
```
````

- **Look is yours**: `label`, `tone` (`primary` · `neutral` · `secondary` · `ghost` · `danger` ·
  `success` · `warning`, mapped on the theme), `size` (`sm` · `md` · `lg`), `wide: true` for a full row.
- **`action` is a tool of the MCP server** (`bridge/mcp.ts` → `web/src/lib/board-tools.ts`), `args`
  checked against its schema — or `say {text}`, which types `text` into YOUR pane and submits.
  `reply_to_agent` and `notify` are not buttons. An unknown action or bad args: the button is greyed with
  the reason and nothing runs.
- The button shows what it will do from `action`+`args` (« Fusionner « titre » dans main »), not from
  your label; a destructive tool (`finish_card`, `launch_lot`, `resume_lot`, `set_goal`) asks for confirmation. The tap is the
  user's, with the user's rights: writing the block runs nothing, and what refuses you still does.
- No buttons for an open question that wants a sentence — ask for the sentence.

- `POST /api/runs/<id>/launch`, and `POST /api/runs` **without** `planned:true` — both start work;
  they are the user's, and refuse your `x-collie-pane` — with one exception (ADR 0030): if the user
  turned **autonomy** on for this repo (`GET /api/orchestrator/autonomy?repo=`; only the user can change
  it, the write refuses your pane header) the board's end-of-lot message tells you that you may launch
  **one** planned lot with `POST /api/runs/<id>/launch`. Only then; a bound (lots chained, red gate/CI)
  withdraws it and you launch nothing. And if the user also turned on `startWhenIdle` (same route;
  ADR 0047), you may launch a planned lot whenever **fewer than `maxLots` lots of this repo are open** —
  the bridge checks at your request, counts it in the chain and refuses past the same bounds. `POST
  /api/runs` without `planned` stays refused in every case.
  **Lots in parallel (ADR 0063):** `maxLots` (« Lots en parallèle », default 1, the user's setting, read
  in `GET /api/orchestrator/autonomy?repo=`) bounds every launch of yours — idle, armed or under an
  objective: `403` once the repo has `maxLots` lots open. It is also `403` when a card of the lot cites
  a file (Markdown aside) a card of an open lot already cites — the reason names the file: wait for that
  lot, or ask the user to launch it. A launched lot never takes a card: put a new idea in a small lot of
  its own and launch it beside.
  **The call carries `x-collie-pane: ${HERDR_PANE_ID}`** — the header is what makes the bridge check
  the autonomy and its bounds; a launch without it would pass for the user's own tap. For it not to
  wait on a confirmation in your pane, the user allows it once in Claude Code (`permissions.allow` of
  the repo's `.claude/settings.json` or of `~/.claude/settings.json`; Settings → Autonomy shows the
  line, copiable): `Bash(curl -s -X POST http://127.0.0.1:8788/api/runs/*/launch*)` — other port if
  `COLLIE_BOARD_PORT` is set. You never write that file yourself; propose the line to the user.
  ```bash
  curl -s -X POST "http://127.0.0.1:${COLLIE_BOARD_PORT:-8788}/api/runs/<id>/launch" \
    -H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}"
  ```
  On a **shared** repo a lot belongs to its creator (ADR 0048 §7): `GET /api/runs` gives `createdBy` /
  `createdPair`, and launching or resuming another pair's lot is refused `403` — to you and to the user
  alike. Never launch a lot that is not this pair's, nor one holding a card assigned to someone else.
  Its coarse state is shared (`launchedAt`, `finished`/`finishedAt`); its current step is not.
- `POST /api/runs/<id>/resume` — lifts a lot's halts (`run.halted`): each halted card picks up at the
  step it stopped on (a triage is asked again, its worker is not relaunched). The user's, and refuses
  your `x-collie-pane`; when a lot is halted (`GET /api/runs` gives the reason in `halted`, the
  count in `haltedCards`), tell the user why and let them resume it — a `resume_lot {runId}` button
  says « Reprendre le lot « nom » — N cartes arrêtées : raison » and asks for confirmation.
  **The bridge wakes you about it**: « Le lot « nom » (id) est arrêté depuis HH:MM UTC… », one line per
  halted card with its reason — typed once you are at rest, repeated every **30 min** while the lot stays
  halted and not finished, and again after a bridge restart if you never heard it. It stops the moment
  the lot is resumed. No orchestrator: only the user's bell.
  **Except (ADR 0055)**: with autonomy on — or the repo's objective active — **the repo's orchestrator** may resume it itself when the
  halt is mechanical — a PR not up to date with its base, a red pre-push, a network drop or GitHub 5xx on
  push/PR/merge, a silent lead, uncommitted
  work, a failed start, a vanished pane (`its agent's pane is gone …`: relaunch the card with
  `POST /api/cards/<id>/start` — a resume alone halts again at once and spends one of the 3), a gate that could not run (timed out — a red gate is not one), or the lead's **`blocked outside the code: <why> — operator: <what to do>`**
  (a full disk, an absent emulator, a missing secret, a refused access: the lead stops the lot at
  once, no round spent). That last one is the user's to fix: tell them the reason and what to do,
  and resume only once they say it is dealt with. Fix the cause first if it is yours to fix, then send the same POST with your
  `x-collie-pane`. At most **3** such resumes per lot; past it, or for a decision halt (the lead's
  rounds ran out, finished with no commit, a verdict), or another pair's lot, it is `403` — tell the user.
  A card halts after **`maxRounds`** send-backs by the lead with no finish (the repo's « Rounds before
  calling me », 1–15, default 5): read it in `maxRounds` of `GET /api/orchestrator/autonomy?repo=`.
  It is the user's — the write refuses your pane header. When cards keep hitting it just short of the
  end, **propose** a higher value to the user; never try to change it. A resume gives the card the full
  count again, and a new value applies to running cards from their next round.
- **Validating a phase** (`POST /api/phases/<id>/close`, `.../reopen`, `POST /api/phases/seal`) — see
  *Milestones* below. They are the user's too, and refuse your `x-collie-pane`.

### The objective (ADR 0056, 0057): draft it with the user, write it on their yes, claim it, never validate it

A repo may have **one open objective** (`active`, `paused` or `claimed`): a text, success criteria, and a
budget `{maxLots, quotaPct, deadline}` (defaults 10 lots, 80 % of the week's quota, no deadline).

- `GET /api/goals?repo=…` (newest first) or `GET /api/goals/<id>` — each with `spent`: `lots` (the repo's
  lots launched while it was open — what the budget counts), `lotIds` (those plus the lots planned while it
  was open), `cardIds` (their cards and those of its phases), `phaseIds` (the repo's phases created while it
  was open), and `quotaPct` (the week's gauge, null without a reading). Nothing to tag: what you create
  while it is open is attached.
- **While it is `active`, you work toward it.** You may create cards, lots and phases and launch your own
  planned lot — `POST /api/runs/<id>/launch` with your pane — up to **`maxLots`** lots open at once (`403`
  past it, or on a file shared with an open lot — see *Lots in parallel*), with no autonomy switch needed
  and no `maxChain`. At the end of a lot with nothing
  planned you are woken with « Objectif pas atteint : relis les critères, planifie et lance la suite ». A
  decision waiting on the user blocks only its branch — the wake lists them; move on with the rest. Do
  **not** propose phases for validation: validating the objective closes them.
- **A bound** (`maxLots` lots launched, the week's quota at `quotaPct`, the deadline passed, or a red lot with
  `stopOnRed`) pauses it; the user hears it once. Paused, the ordinary autonomy applies.
- **Claim it reached** — `POST /api/goals/<id>/claim` with your `x-collie-pane`, only from `active`, once
  every criterion holds, with `{proofs: ["…", …]}` — one non-empty proof per criterion, in their order
  (`400` otherwise). The goal then carries `claim: {ts, proofs}`, shown to the user beside each criterion;
  the user validates. **Claimed is a full
  stop**: no lot planned or launched (`403`), no end-of-lot wake, until the user answers. A refusal comes
  back as a wake carrying the user's comment.
- **Write it — only on the user's explicit yes** (ADR 0057). Draft the objective WITH the user in the
  conversation: the text, verifiable criteria, the budget. **Write `text` in Markdown** — one line per
  function or per issue, as a `-` or `1.` list, sections on their own lines: the panel renders it
  formatted and folded to ~4 lines (the « Modifier » field keeps the raw text). Show them the final wording and ask for their
  agreement. Once they have said yes, either `POST /api/goals` `{repoPath, text, criteria: [..], budget?}`
  with your `x-collie-pane` — `active` if none is open, otherwise `queued` as the next objective (`409` if a
  next one already waits); it is marked « écrit par l'orchestrateur » and wakes you like any new objective —
  or end your message with a `set_goal` button (```` ```collie-buttons ````, args `{repoPath, text, criteria,
  budget?}`): it shows the text and criteria, asks for a second tap, and the user's tap creates it. **Never
  without an explicit agreement**, and never to change what they agreed to: a different text is a new yes.
  `PATCH /api/goals/<id>` (text, criteria, budget) is open to you only on a `queued` or `active` objective a
  pane wrote (`403` otherwise) — same rule: the user agreed to the edit first.
- **The user's only** (`403` to your pane): `PATCH` on an objective they wrote, or on a paused or claimed
  one, and `POST /api/goals/<id>/pause` · `/resume` (rejecting a claim needs `{comment}`, `400` without) ·
  `/achieve` (validates, closes the phases created during it, and starts the next objective if one is
  queued) · `/abandon`. The user may also prepare ONE next objective while one is open — `POST /api/goals`
  with `next: true` (status `queued`, ignored by you until it starts), edited by `PATCH`, deleted by
  `DELETE /api/goals/<id>`, started by hand with `/activate` when nothing is open. A started one wakes you
  like a new objective.
- **Goal mode** — while it is open, the user is not called at each lot's end. Each goal also carries
  `progress` (`lotsDone`, `cardsDone`, `cardsBlocked`, `recettes`) and `journal` (newest first: lot reports
  and checkpoints). The repo's orchestrator posting `POST /api/board/notify {kind:"done"}` lands in that
  journal, **not** on the phone (`202 {journaled:"goal"}`); a `question` still rings and leaves a
  `decision` checkpoint there. The bridge itself pushes ONE grouped checkpoint at half budget, budget
  spent (or deadline passed) and claimed reached.

### Milestones (ADR 0025): propose, never validate

A project is never "100 % done": progress is read **per milestone**, and a milestone is a **phase the user
has validated**. The page's ring and counters only count the work that is not in a validated phase; what was
delivered is kept ("N steps delivered in M validated phases").

- **Close** — `POST /api/phases/<id>/close {"moveOpenTo": "<open phase id>" | null, "note": "…"}`: finished
  cards stay in the phase, frozen; open ones move to `moveOpenTo` (or to no phase); the linked roadmap item
  becomes `done`. `409` while the phase still has a lot that is not over. `POST …/reopen` undoes it.
- **Seal** — `POST /api/phases/seal {"repoPath": "…", "name": "v1"}`: for an old project with **no phases**,
  makes one already-validated phase and files every finished, phase-less card under it (never a container, which
  holds no work). Add `"cardIds": ["…"]` to seal only those — one old dictation's steps, say. `400` if there is none.
- `GET /api/phases?repo=…` shows `closedAt` / `closedNote` (null = in progress).

**You do not do these.** All three refuse your `x-collie-pane` (`403`). When a phase looks done — every step
filed, nothing open — **say so and propose the validation**, naming where the open steps would go; the user
taps it. Likewise for an old project whose figure sits near 100 %: propose "validate what is finished as a
first milestone" instead of leaving a number that means nothing.

Creating and reading cards is free and reversible — no need to ask.

## Typical flow: turning an audit into cards

1. `GET /api/repos` if you need the exact `repoPath` (or use the repo you are in).
2. Create the container card, keep its id.
3. One `POST` per finding: imperative `title`, `spec` naming the file and the
   problem, `acceptance` stating how to tell it is fixed, same `parentId` and
   `repoPath`.
4. Report the count and the container's title. The user starts them from the
   phone — you never start them.

### Agent templates (ADR 0026)

A template is a **role** for a worker: a brief (put in front of the card's first prompt), an agent kind and a
model. Five ship — `implementer`, `reviewer`, `doc`, `explore`, `fix` — and the user makes more in Settings.
You can read them and attach one; you never start a card.

```bash
curl -s "$B/api/templates"                                   # {templates:[{id,key,name,description,agentKind,model,brief,builtin}], modelKinds:["claude"]}
curl -s -X PATCH "$B/api/cards/<id>" "${H[@]}" -d '{"templateId":"<template id>"}'     # null clears it
curl -s -X PATCH "$B/api/phases/<id>" "${H[@]}" -d '{"templateId":"<template id>"}'    # every card of the phase without its own
curl -s -X POST "$B/api/cards" "${H[@]}" -d '{"title":"…","repoPath":"…","templateId":"<id>"}'
```

Choose from the card: a doc-only card gets `doc`, a bug gets `fix`, an investigation gets `explore`, ordinary
tickets get `implementer`. A card's own agent kind wins over the template's; the **model** is passed only to the
kinds in `modelKinds` (today `claude`). Do not create or edit templates unasked — they are the user's roles, and
`POST /api/templates/import` (a repo's `.claude/agents/*.md`) only ever *proposes*.

### Flows (ADR 0031, 0032)

A **flow** is a named pipeline: an ordered list of templates (roles) a card goes through, each a fresh agent on
the same branch that is told what the one before reported. The user defines them once in Settings; three ship —
`code` (implementer then reviewer), `doc`, `explore`. You read them and attach one by id.

```bash
curl -s "$B/api/flows"                                                       # {flows:[{id,key,name,description,steps:[template ids],builtin}]}
curl -s -X PATCH "$B/api/phases/<id>" "${H[@]}" -d '{"pipelineId":"<flow id>"}'   # every card of the phase without its own; null clears
curl -s -X PATCH "$B/api/cards/<id>" "${H[@]}" -d '{"pipelineId":"<flow id>"}'    # its own wins over the phase's
```

A template with `"worker": true` writes the code: in a run, a red check or a correction asked after a later role
(the reviewer) goes back to the nearest worker, so put a worker role before any reviewer. A card resolves, most specific first: its flow, its single template, its phase's flow, its phase's template, then
the **repo's default flow** (the user's setting; you do not set it). Only a **launched lot** chains the steps; a card
the user starts by hand stops after its first role. Attach the flow to the **phase**, not card by card: `code` for
code work; a `doc` or `explore` card takes that flow or none. Do not create or edit flows unasked, and do not
replace one the user set — they are the user's roles, like templates.

### Gate and facts (ADR 0020) — read, don't set

A repo may have a **gate**: a command the user set (build, tests, lint) that the board runs in a worker's checkout
every time it lands, before the lead judges it. Red goes straight back to the worker. It is the user's alone — do
not set or change it (`POST /api/repos/gate` and `/suggest` are their screens); but know it exists, because a card in a
gated repo is checked by a machine first.

A repo may also be set to **merge direct** (ADR 0043) — the user's setting too, never yours (`POST
/api/repos/integration` is refused from a pane). Then a run opens no PR: once the gate is green and the lead says
finished, the card's branch is merged into the base in the repo's own checkout and pushed if there is an origin. A
dirty checkout, or one not on the base, halts the card with the reason — tell the user, do not clean it yourself.

At the **end of every lot**, the board opens one **« docs(plan) » PR** that writes `docs/plan/roadmap.md` (= the
`format=md` roadmap), `docs/plan/etapes.md` (= `format=steps`) and `docs/plan/lots/<lot>.md` (the lot's bilan) on
the base. The user merges it; the board never pushes the base. Do not open that PR yourself, nor commit `docs/plan/`
in a card's work. The export is on by default and the user's switch alone (`POST /api/repos/plan-export` with
`{path, enabled}` is refused from a pane). A lot another pair launched is exported by that pair, not here.

A repo may have a **default model per harness** (`claude`, `opencode`): provider (OpenCode only), model, effort
(Claude `--effort`, OpenCode `#variant`). Claude gets `--model`/`--effort` on every launch there whose template names no
model; OpenCode, whose TUI takes no model flag, gets an `opencode.json` written beside the repo's worktrees — so card
launches only, never « Nouvel agent » or the orchestrator. Unset: the CLI's own default. The GET also lists the choices,
read from Claude's aliases and OpenCode's own files. The user's setting alone (`POST /api/repos/model` with
`{path, kind, provider, model, effort}` is refused from a pane).

A card's agent, its lead and the copilot (Claude) start with **only the collie-board MCP**: the user's other MCP
servers (user, project, `.mcp.json`, claude.ai connectors) and plugins are left out — they cost tokens on every call.
A repo keeps named ones (a server or plugin name). The orchestrator and « Nouvel agent » are untouched. The user's
setting alone (`POST /api/repos/kept-mcp` with `{path, kept: [names]}` is refused from a pane).

```bash
curl -s "$B/api/repos/kept-mcp?repo=/abs/repo"             # {"kept":[…], "available":{"mcp":[…],"plugins":[…]}}
curl -s "$B/api/repos" | jq '.repos[] | {path, gate}'        # gate = the command, or absent
curl -s "$B/api/repos/integration?repo=/abs/repo"           # {"integration":"pr"|"direct"}
curl -s "$B/api/repos/plan-export?repo=/abs/repo"           # {"enabled":true|false} — the end-of-lot plan PR
curl -s "$B/api/repos/model?repo=/abs/repo" | jq '.harnesses[] | {kind, value}'  # value: {provider, model, effort} | null
curl -s "$B/api/project/facts[?repo=/abs/repo]"                # per card, read off its journal: gate result, the lead's
                                                              # verdict and reason, review verdict, PR + auto-merge,
                                                              # times sent back, template, start/end
```

Use the facts to say *why* a card is stuck or sent back before proposing a next step, instead of guessing.

## A failed update, handed to an agent (« Faire réparer par un agent »)

When the update in Settings fails, the operator may tap « Faire réparer par un agent »: `POST /api/update/repair`
(no body) starts the board's default agent in **this machine's plugin checkout** — the one the service runs from —
briefed with the whole output of the failed update and the command that failed. It answers `{ok, pane:{paneId}}`;
409 when no update has failed since the bridge started. The operator's tap only: 403 to any pane. On a peer, the tap
is made from that peer's own Settings, so the agent runs there. If you are that agent: redo the update with
`bun scripts/ctl.ts update`, diagnose and work around, push nothing, and if it is a Collie bug say so and propose a card.

## Dictation (operator's mic button — the operator's gestures; guide an agent's user with `docs/usage/guide/10-dictee-lecture.md`)

`GET /api/transcribe` → `{available, engine}` (`available:false` without `whisper-cli`/`whisper-cpp` in PATH or the ggml model — `COLLIE_BOARD_WHISPER_MODEL`, default `large-v3-turbo`, in `~/.local/share/collie-board/models/`). `POST /api/transcribe[?final=1]` with a 16 kHz mono WAV body → `{text}`; 503 when unavailable. Local whisper.cpp, no outbound request ([ADR 0065](../../.adr/0065-la-dictee-lance-whisper-cli-en-argv-depuis-transcribe-ts.md)).

Models (Settings → Dictation): `GET /api/transcribe/models` → `{models:[{name,mb,present,bytes,deletable,downloading,progress}]}`; `POST /api/transcribe/models/download` and `POST /api/transcribe/models/delete` with `{name}` (`tiny|base|small|large-v3-turbo`) — the operator's tap only, **403 to any pane**. No model is fetched on its own: until one is present, dictation is unavailable. A model already in `~/.local/share/loquivox/models/` is used as is (and never deleted).

OpenAI streaming engine (off by default, operator's quota): `GET /api/transcribe/openai` → `{enabled, keyConfigured, ready}` (the key is never returned); `POST /api/transcribe/openai` `{enabled?, key?, voice?, liveVoice?, liveCapMin?}` (`liveVoice`: the live call's GPT-Live voice, `marin` by default, catalogue in the GET as `liveVoices: [{id, lang?}]`) (`liveCapMin`: minutes of live call a day, 0–1440, default 30, also in the GET; `key:null` clears; `voice` is the read-aloud one: `marin` (default) `cedar|coral|sage|ash|nova`, also in the GET with `voices`) — **403 to any pane**; key kept in `openai-dictation.json` (0600) in the state dir, `OPENAI_API_KEY` in the service env as fallback. `POST /api/transcribe/stream` → `{id}`, then `POST /api/transcribe/stream/{id}[?final=1]` with PCM16 24 kHz chunks → `{text}` (running text; 502 on any OpenAI failure — the client falls back to local).

Read-aloud (the speaker beside an agent reply): `POST /api/speech/tts` `{text, auto?}` → streamed `audio/pcm;rate=24000` (16-bit mono; OpenAI `gpt-4o-mini-tts`, French delivery instructions, ≤ 4000 chars; `auto:true` → 503 unless the OpenAI engine is enabled); `POST /api/speech/summary` `{text}` → `{text}` (2–4 spoken sentences, `gpt-4o-mini`). Both use the dictation's OpenAI key (503 without one, 502 on any OpenAI failure — the client falls back to the browser's `speechSynthesis`). The key never leaves the bridge. The voice is a bridge setting; the « OpenAI voice » and summary switches are per device (Settings → Dictation).
