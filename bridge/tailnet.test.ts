import { describe, expect, test } from "bun:test";
import { tailnetHosts } from "./tailnet.ts";

describe("tailnetHosts", () => {
  test("the MagicDNS name, bare and with the bridge port, without its trailing dot", () => {
    expect(tailnetHosts('{"Self":{"DNSName":"box.tail1.ts.net."}}', 8788)).toEqual([
      "box.tail1.ts.net",
      "box.tail1.ts.net:8788",
    ]);
  });

  test("nothing when the status is unreadable or has no name", () => {
    expect(tailnetHosts("", 8788)).toEqual([]);
    expect(tailnetHosts('{"Self":{}}', 8788)).toEqual([]);
  });
});
