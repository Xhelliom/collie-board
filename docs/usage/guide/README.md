# Collie Board user guide

**Status:** ✅ decided — written 2026-12-02 from the app's labels (`web/src/i18n/messages/`).

One short page per task: **where to tap**, **what you should see**, **common traps**. Screen and
button names are those of the app in English. Installing and running it are covered elsewhere
([`../04-install.md`](../04-install.md), [`../09-manage-update.md`](../09-manage-update.md)).

> An agent asked “how do I do X in Collie Board?” reads the page from the table below **before**
> answering ([skill](../../../skills/collie-board/SKILL.md), section “Helping a user”).

| I want to… | Page |
|---|---|
| Add a project, start the orchestrator | [01-getting-started.md](./01-getting-started.md) |
| Create a card | [02-create-a-card.md](./02-create-a-card.md) |
| Start a card and follow its progress | [03-start-and-follow.md](./03-start-and-follow.md) |
| Answer an agent that is waiting for me | [04-answer-an-agent.md](./04-answer-an-agent.md) |
| Take a card in hand | [05-take-a-card-in-hand.md](./05-take-a-card-in-hand.md) |
| Phases, lots, roadmap, objective | [06-phases-lots-roadmap.md](./06-phases-lots-roadmap.md) |
| Test a delivery by hand, report a failure | [07-manual-testing.md](./07-manual-testing.md) |
| Discuss, mention someone or an agent | [08-discussion-mentions.md](./08-discussion-mentions.md) |
| Set up notifications | [09-notifications.md](./09-notifications.md) |
| Dictate, have a reply read aloud | [10-dictation-read-aloud.md](./10-dictation-read-aloud.md) |
| Know what each Settings tab holds | [11-settings.md](./11-settings.md) |
| Drive several machines, work with others | [12-machines-and-people.md](./12-machines-and-people.md) |

**Finding your way.** Navigation bar: **Home** · **Projects** · **Agents** (+ **Settings**).
Inside a project, tabs: **Cards** · **Project** · **Discussion** · **Open PRs** · **Roadmap** ·
**Testing** · **Documents** · **Settings** (some under **More**). Board columns: **To do** ·
**In progress** · **To review** · **Done**.

**Gestures reserved to the operator.** Downloading a dictation model, saving an OpenAI key, validating
a phase or an objective, launching a lot, pairing a machine: these are the person's gestures, not an
agent's (the API answers `403` to a pane). The agent explains where to tap; it does not do it for them.
