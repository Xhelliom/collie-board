// Side effect, imported first by every entry point and by config.ts: the old COLLIE_BOARD_* names are
// translated before any module reads HERDWISE_* (legacy-names.ts, ADR 0076).
import { adoptLegacyEnv } from "./legacy-names.ts";

adoptLegacyEnv(process.env, (line) => console.warn(line));
