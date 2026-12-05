import { describe, expect, it } from "bun:test";

import { ctlCommand } from "./ctl-command.ts";

describe("ctlCommand", () => {
  it("is the Herdr plugin action under herdr 0.9, or with no engine known", () => {
    expect(ctlCommand("restart", { engine: "herdr09", hc: null })).toBe("herdr plugin action invoke restart --plugin herdr.herdwise");
    expect(ctlCommand("update", null)).toBe("herdr plugin action invoke update --plugin herdr.herdwise");
  });

  it("is the checkout's ctl script, by absolute path, under herdr-core (no plugin actions there)", () => {
    expect(ctlCommand("restart", { engine: "hc", hc: null }, "/opt/collie/scripts/herdwise-ctl.sh")).toBe(
      "bash '/opt/collie/scripts/herdwise-ctl.sh' restart",
    );
    expect(ctlCommand("update", { engine: "hc", hc: null })).toMatch(/^bash '\/.+\/scripts\/herdwise-ctl\.sh' update$/);
  });
});
