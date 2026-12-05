// The machine's own tailnet name, read once at startup and accepted as a Host (S1, revue 2026-12):
// the Host allowlist is on by default, and an install whose .env predates it has no
// COLLIE_BOARD_PUBLIC_HOSTS — without this the phone would be cut off by the update.

/** `name` and `name:port` (http serve mode) from `tailscale status --json`; [] when unreadable. */
export function tailnetHosts(statusJson: string, port: number): string[] {
  try {
    const name = JSON.parse(statusJson)?.Self?.DNSName;
    if (typeof name !== "string" || !name) return [];
    const host = name.replace(/\.$/, "");
    return [host, `${host}:${port}`];
  } catch {
    return [];
  }
}

/** Runs `tailscale status --json` (argv, no shell, 3 s cap); [] when tailscale is absent or down. */
export function readTailnetHosts(port: number): string[] {
  try {
    const r = Bun.spawnSync(["tailscale", "status", "--json"], { timeout: 3000, stderr: "ignore" });
    return r.exitCode === 0 ? tailnetHosts(r.stdout.toString(), port) : [];
  } catch {
    return [];
  }
}
