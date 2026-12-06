// Fills an EMPTY demo bridge with one invented project. Never run it against a real board:
//   BASE=http://127.0.0.1:8799 REPO=/abs/path/to/an/empty/git/repo node seed.mjs
import { writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:8799";
const REPO = process.env.REPO;
if (!REPO) throw new Error("REPO=<absolute path of the demo git repo> is required");

async function api(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

if ((await api("GET", "/api/cards")).cards.length) throw new Error("this board already has cards — seed only an empty demo bridge");

await api("POST", "/api/repos/listed", { path: REPO, listed: true });

const { roadmap } = await api("PUT", "/api/roadmap", {
  repoPath: REPO,
  revision: 0,
  vision: "Tide times any sailor reads at a glance — on any phone, even with no signal.",
  items: [
    { name: "Foundations", goal: "Stations, tide data and the first chart", status: "done" },
    { name: "Offline first", goal: "A week of tides in your pocket, synced when the signal is back", status: "active" },
    { name: "Weather alerts", goal: "Wind and swell warnings for saved spots", status: "planned", condition: "the marine forecast API contract" },
    { name: "Passage planning", goal: "Plan a route across several tide gates", status: "planned" },
    { name: "Crew sharing", goal: "Share a spot list with your crew", status: "later", direction: "Sail together" },
  ],
});
const item = (name) => roadmap.items.find((i) => i.name === name).id;

const phase = async (name, goal) => (await api("POST", "/api/phases", { repoPath: REPO, name, goal, roadmapItemId: item(name) })).phase.id;
const foundations = await phase("Foundations", "Stations, tide data and the first chart");
const offline = await phase("Offline first", "A week of tides in your pocket");

const card = async (title, status, phaseId, spec, extra = {}) =>
  (await api("POST", "/api/cards", { title, status, phaseId, repoPath: REPO, spec, acceptance: ["works on a phone", "covered by a test"], ...extra })).card.id;

for (const t of ["Import the harbour stations list", "Tide curve for one day", "Station search by name"]) await card(t, "done", foundations, t);

const ids = {
  cache: await card("Cache seven days of tide tables", "done", offline, "Store the next seven days per station in IndexedDB."),
  shell: await card("Offline app shell", "done", offline, "Serve the shell from the service worker."),
  sync: await card("Sync queue for saved spots", "working", offline, "Queue edits made offline and replay them."),
  banner: await card("Offline banner with retry", "working", offline, "Say when the data is stale, offer a retry."),
  surge: await card("Storm surge data source", "blocked", offline, "Pick a source for surge corrections."),
  swipe: await card("Swipe between days on the chart", "review", offline, "Swipe left or right to change day."),
  night: await card("Night watch chart palette", "ready", offline, "A red-on-black palette that keeps night vision."),
  pdf: await card("Export a passage plan to PDF", "backlog", offline, "One page: tide gates, times, heights."),
};

await api("POST", `/api/phases/${foundations}/close`, {});

const lot = async (name, position, cardIds) =>
  (await api("POST", "/api/runs", { planned: true, name, position, phaseId: offline, foldInCap: 2, maxParallel: 3, cardIds })).run?.id;
const lots = {
  storage: await lot("Storage", 0, [ids.cache, ids.shell]),
  sync: await lot("Sync", 1, [ids.sync, ids.banner, ids.surge, ids.swipe]),
  polish: await lot("Polish", 2, [ids.night, ids.pdf]),
};

// capture.mjs reads the ids it needs to dress up what a live herd would have reported.
writeFileSync(new URL("./seeded.json", import.meta.url), JSON.stringify({ repo: REPO, phases: { foundations, offline }, cards: ids, lots }, null, 2));
console.log("seeded", REPO);
