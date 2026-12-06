// Shoots the real UI, served by a seeded demo bridge (seed.mjs), into shots/.
//   node capture.mjs            every scene
//   node capture.mjs live       one scene
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { fakeLiveCall, install, liveEvent } from "./mocks.mjs";

const BASE = process.env.BASE ?? "http://127.0.0.1:8799";
const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url), "utf8"));
const REPO = seeded.repo;
const q = `?repo=${encodeURIComponent(REPO)}`;
const PHONE = { width: 412, height: 892 };
const DESK = { width: 1440, height: 900 };
const ORCH = "w1:p1";
const now = Date.now();

const C = seeded.cards;
const ME = "maya@example.com", JONAS = "jonas@example.com", LIN = "lin@example.com";
const people = {
  me: ME,
  pair: "pair-studio",
  people: [ME, JONAS, LIN],
  names: {
    [ME]: { name: "Maya Okafor", initials: "MO", email: ME },
    [JONAS]: { name: "Jonas Weber", initials: "JW", email: JONAS },
    [LIN]: { name: "Lin Tran", initials: "LT", email: LIN },
  },
};
// What a launched lot looks like from the herd: one live agent per card in flight.
const live = {
  [C.sync]: { n: 2, status: "working", by: ME, said: "Replaying the queued edits against the API", ctxPct: 38, min: 7 },
  [C.banner]: { n: 3, status: "working", by: JONAS, said: "Wiring the retry button to the sync queue", ctxPct: 21, min: 4 },
  [C.surge]: { n: 4, status: "blocked", by: LIN, said: "Which surge feed do we trust: national or harbour?", ctxPct: 12, min: 2 },
};
const titles = {};
const agent = (n, extra) => ({
  paneId: `w1:p${n}`,
  workspaceId: "w1",
  workspaceLabel: "tidewatch",
  workspaceNumber: 1,
  tabId: `w1:t${n}`,
  agent: "claude",
  status: "working",
  cwd: "~/git/tidewatch",
  focused: false,
  model: "Sonnet 5.5",
  ...extra,
});
const herd = () =>
  Object.entries(live).map(([cardId, a]) =>
    agent(a.n, { status: a.status, cardId, cardTitle: titles[cardId], said: a.said, ctxPct: a.ctxPct, statusSince: now - a.min * 60_000 }),
  );
const dress = (r) => ({
  ...r,
  identities: { [REPO]: people },
  cards: r.cards.map((c) => {
    titles[c.id] = c.title;
    const a = live[c.id];
    const who = { createdBy: ME, assignee: a?.by ?? (c.id === C.swipe ? JONAS : c.id === C.night ? LIN : null) };
    if (!a) return { ...c, ...who };
    return { ...c, ...who, runtime: { paneId: `w1:p${a.n}`, agent: "claude", agentStatus: a.status, cwd: "~/git/tidewatch", workspaceId: "w1", workspaceLabel: "tidewatch" } };
  }),
});

const say = (role, text, i) => ({ uuid: `t${i}`, ts: new Date(new Date().setHours(14, 10 + i, 0)).toISOString(), role, parts: [{ kind: "text", text }] });
const talk = [
  say("user", "We ship offline mode this month. What's the plan?", 1),
  say(
    "assistant",
    "Here is how I'd cut it:\n\n- **Storage** — cache seven days of tide tables, offline app shell\n- **Sync** — sync queue, offline banner, storm surge source, day swipe\n- **Polish** — night palette, PDF export\n\nStorage and Sync don't wait on the design work, so they can start now. I filed the eight cards in the phase **Offline first** and updated the roadmap.",
    2,
  ),
  say("user", "Good. Launch Sync when Storage is merged.", 3),
  say("assistant", "Storage is merged — both PRs green. **Sync** is running: three agents, each in its own worktree. I'll call you if one gets stuck.", 4),
];

// Every scene sees a connected herd and never the name of the machine the capture runs on.
const base = {
  "GET /api/snapshot": (s) => ({ ...s, bridge: "connected", agents: herd(), sessions: [{ name: "default", isPrimary: true, reachable: true, agents: 3, working: 2, blocked: 1 }] }),
  "GET /api/cards": dress,
  "GET /api/runs": (r) => ({ runs: r.runs.map((l) => (l.id === seeded.lots.sync ? { ...l, launchedAt: now - 9 * 60_000 } : l)) }),
  "GET /api/peers": { name: "studio", invitation: null, inbound: [], outbound: [], environments: [], error: null },
  "GET /api/herd": { peers: [], local: { name: "studio", engine: null } },
  "GET /api/orchestrator": { paneId: ORCH, running: true, working: false, ctxPct: 31, memoryUpdatedAt: now - 3_600_000, roadmapRevision: 1 },
  [`GET /api/pane/${ORCH}/history`]: { paneId: ORCH, available: true, entries: talk, hasMore: false, total: talk.length, fileTruncated: false, queued: [] },
  [`GET /api/pane/${ORCH}`]: { paneId: ORCH, text: "", truncated: false, revision: 1 },
  "GET /api/transcribe/openai": { keyConfigured: true },
  "POST /api/voice/session": { sdp: "demo", call: "demo" },
  "GET /api/voice/replies": { cursor: 0, replies: [] },
  "POST /api/voice/hangup": { ok: true },
};

const remote = (n, cardTitle, status, said, ctxPct, min) =>
  agent(n, { paneId: `p${n}`, workspaceLabel: "ferry-api", cwd: "~/git/ferry-api", status, cardTitle, said, ctxPct, statusSince: now - min * 60_000 });
const machines = {
  "GET /api/peers": {
    name: "studio",
    invitation: null,
    inbound: [],
    outbound: [
      { name: "workshop", url: "https://workshop.example", pairedAt: "2026-11-02T10:00:00.000Z" },
      { name: "render-box", url: "https://render-box.example", pairedAt: "2026-11-20T10:00:00.000Z" },
    ],
    environments: [],
    error: null,
  },
  "GET /api/herd": {
    local: { name: "studio", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } } },
    peers: [
      {
        peer: "workshop", state: "connected", error: null, pair: "pair-workshop", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } },
        agents: [
          remote(7, "Timetable import from GTFS", "working", "Parsing the winter timetable", 44, 12),
          remote(9, "Booking API: seat holds", "blocked", "Hold seats for 10 or 15 minutes?", 17, 3),
        ],
      },
      {
        peer: "render-box", state: "connected", error: null, pair: "pair-render", engine: { engine: "hc", hc: { version: "0.1.20", generation: 3 } },
        agents: [remote(3, "Render the harbour map tiles", "working", "Zoom level 12 of 16", 26, 31)],
      },
    ],
  },
};

const thread = {
  [`GET /api/project/comments`]: {
    comments: [
      { id: 1, ts: now - 42 * 60_000, by: JONAS, as: "person", text: "@maya the offline banner is up for review — can you try it on the boat tablet?", mentions: ["maya"] },
      { id: 2, ts: now - 30 * 60_000, by: null, as: "orchestrator", text: "Sync is 0 of 4 merged: two cards in flight, one waiting on the surge feed question.", mentions: [] },
      { id: 3, ts: now - 21 * 60_000, by: LIN, as: "person", text: "National feed for the surge data, it covers every station we list.", mentions: [] },
      { id: 4, ts: now - 12 * 60_000, by: ME, as: "person", text: "Agreed. @jonas testing the banner tonight, I'll leave notes on the card.", mentions: ["jonas"] },
    ],
    sync: { syncedAt: now - 40_000, retrying: false, pending: [] },
  },
};

const scenes = {
  orchestrator: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByRole("button", { name: "Open the orchestrator chat" }).click();
      await page.waitForTimeout(900);
      await shot("1-orchestrator");
    },
  },
  project: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await shot("2-project");
      await page.goto(`${BASE}/board/roadmap${q}`);
      await page.waitForTimeout(1200);
      await shot("2-roadmap");
    },
  },
  autonomy: {
    path: `/board/settings${q}#project-autonomy`,
    overrides: {
      "GET /api/orchestrator/autonomy": { autonomy: { enabled: true, maxChain: 3, stopOnRed: true, chained: 1, armed: true, startWhenIdle: true, maxRounds: 3, maxLots: 2 } },
    },
    run: (page, shot) => shot("4-autonomy"),
  },
  lots: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByText("The phase's lots, in order").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.mouse.move(200, 500);
      await page.mouse.wheel(0, -230); // back up to the phase's ring, clear of the sticky header
      await page.waitForTimeout(500);
      await shot("5-lots");
    },
  },
  board: {
    path: "/board",
    viewport: DESK,
    run: (page, shot) => shot("board-desk"),
  },
  collab: {
    path: `/board/thread${q}`,
    overrides: thread,
    run: (page, shot) => shot("6-collab"),
  },
  machines: {
    path: "/spaces",
    viewport: DESK,
    overrides: machines,
    run: (page, shot) => shot("7-machines"),
  },
  live: {
    path: `/board/project${q}`,
    async run(page, shot) {
      await page.getByRole("button", { name: "Open the orchestrator chat" }).click();
      await page.getByRole("button", { name: "Talk live" }).click();
      await page.waitForFunction(() => window.__live?.onmessage);
      await liveEvent(page, { type: "session.started" });
      const lines = [
        ["input", "Where are we on offline mode?"],
        ["output", "Storage is merged. Sync is running: two cards in progress, one waiting for your answer on the surge data."],
        ["input", "Use the national feed. And launch Polish after."],
        ["output", "Done — the agent has your answer, and Polish is queued."],
      ];
      let n = 0;
      for (const [side, text] of lines) {
        await liveEvent(page, { type: `session.${side}_transcript.delta`, delta: text });
        await page.waitForTimeout(400);
        await shot(`3-live-${++n}`);
      }
    },
  },
};

mkdirSync(new URL("./shots/", import.meta.url), { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome-stable",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
for (const [name, scene] of Object.entries(scenes)) {
  if (process.argv[2] && process.argv[2] !== name) continue;
  const ctx = await browser.newContext({ viewport: scene.viewport ?? PHONE, deviceScaleFactor: 2, locale: "en-US", colorScheme: "dark", permissions: ["microphone"] });
  const page = await ctx.newPage();
  await fakeLiveCall(page);
  await install(page, { ...base, ...scene.overrides });
  await page.goto(BASE + scene.path);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(800);
  await scene.run(page, (file) => page.screenshot({ path: new URL(`./shots/${file}.png`, import.meta.url).pathname }));
  await ctx.close();
  console.log("shot", name);
}
await browser.close();
