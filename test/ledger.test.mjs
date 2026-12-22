import { describe, expect, it } from "vitest";
import { addEntry, liveCommit } from "../src/ledger.mjs";
import { LEDGER } from "./ledger-sample.mjs";

const entry = {
  site: "algo", host: "algo.shippit.live", version: "11112222-aaaa", sha: "abcdef0123456789", when: "2026-12-23 09:00", what: "a | b\nc",
};

describe("deployments.md", () => {
  it("adds the row on top of the right table and moves the live line, nothing else", () => {
    const before = LEDGER.split("\n");
    const after = addEntry(LEDGER, entry).split("\n");
    expect(after.filter((l) => !before.includes(l))).toEqual([
      "## live (2026-12-23)",
      "| `algo.shippit.live` | `11112222` | `abcdef0` | 2026-12-23 09:00 |",
      "| 2026-12-23 09:00 | `11112222` | `abcdef0` | a / b c |",
    ]);
    expect(after).toHaveLength(before.length + 1);
    expect(after.findIndex((l) => l.includes("a / b c"))).toBe(after.findIndex((l) => l.includes("run links")) - 1);
  });

  it("refuses a site with no table instead of writing into the next one", () => {
    expect(() => addEntry(LEDGER, { ...entry, site: "mail" })).toThrow(/no table/);
    expect(() => addEntry(LEDGER.replace("### algo\n", "### algo\n\n### other\n"), entry)).toThrow(/no table/);
    expect(() => addEntry(LEDGER, { ...entry, host: "x.shippit.live" })).toThrow(/no live line/);
  });

  it("finds the commit behind a live version", () => {
    expect(liveCommit(LEDGER, "e9f7aae5-f244-4212")).toBe("ee9c882");
    expect(liveCommit(LEDGER, "ffffffff-f244-4212")).toBeNull();
  });
});
