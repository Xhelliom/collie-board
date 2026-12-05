import { describe, expect, test } from "bun:test";

import { join } from "node:path";

import { adoptLegacyEnv, adoptLegacyPaneHeader, stateDirIn } from "./legacy-names.ts";

describe("adoptLegacyEnv", () => {
  test("an old COLLIE_BOARD_ name fills its missing HERDWISE_ name, with one warning naming them all", () => {
    const env: Record<string, string | undefined> = { COLLIE_BOARD_PORT: "9000", COLLIE_BOARD_TRUSTED_USER: "me@x", PATH: "/bin" };
    const warns: string[] = [];
    adoptLegacyEnv(env, (l) => warns.push(l));
    expect(env.HERDWISE_PORT).toBe("9000");
    expect(env.HERDWISE_TRUSTED_USER).toBe("me@x");
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("COLLIE_BOARD_PORT");
    expect(warns[0]).toContain("deprecated");
  });

  test("the new name wins when both are set, and nothing old means no warning", () => {
    const env: Record<string, string | undefined> = { COLLIE_BOARD_PORT: "9000", HERDWISE_PORT: "8788" };
    const warns: string[] = [];
    adoptLegacyEnv(env, (l) => warns.push(l));
    expect(env.HERDWISE_PORT).toBe("8788");
    const clean: Record<string, string | undefined> = { HERDWISE_PORT: "1" };
    adoptLegacyEnv(clean, (l) => warns.push(l));
    expect(warns).toHaveLength(1); // the shadowed old name is still named, once
  });
});

describe("adoptLegacyPaneHeader", () => {
  test("an agent still sending x-collie-pane stays an agent", () => {
    const h = new Headers({ "x-collie-pane": "w1_p2" });
    adoptLegacyPaneHeader(h);
    expect(h.get("x-herdwise-pane")).toBe("w1_p2");
  });

  test("the new header is never overwritten by the old one", () => {
    const h = new Headers({ "x-collie-pane": "old", "x-herdwise-pane": "new" });
    adoptLegacyPaneHeader(h);
    expect(h.get("x-herdwise-pane")).toBe("new");
  });
});

describe("stateDirIn", () => {
  const has = (...files: string[]) => (p: string) => files.some((f) => p === join("/s", f));
  test("decided on board.db: an empty herdwise dir never hides the old board", () => {
    expect(stateDirIn("/s", has())).toBe(join("/s", "herdwise"));
    expect(stateDirIn("/s", has("collie-board/board.db", "herdwise"))).toBe(join("/s", "collie-board"));
    expect(stateDirIn("/s", has("collie-board/board.db", "herdwise/board.db"))).toBe(join("/s", "herdwise"));
  });
});
