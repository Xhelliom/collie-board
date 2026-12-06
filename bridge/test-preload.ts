// Loaded before every `bun test` (bunfig.toml): `trustFolder` writes $CLAUDE_CONFIG_DIR/.claude.json.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { usageTracker } from "./usage.ts";

process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "collie-claude-"));

// Nor the real account's quota: a lot launched by a test ran `claude -p /usage` and left the week's gauge
// in the shared tracker, pausing the objectives of whichever file ran next.
Object.assign(usageTracker, { read: async () => null });
