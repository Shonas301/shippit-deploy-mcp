import { describe, expect, it } from "vitest";
import { git, dirOf, commit, call, ship, cloudflare, calls, deploys, ledger } from "./harness.mjs";

describe("ship: state", () => {
  it("skips what is already live, unless told to redeploy", async () => {
    await ship({ targets: [{ site: "algo" }] });
    expect((await ship({ targets: [{ site: "algo" }] })).text).toContain("nothing to ship");
    await ship({ targets: [{ site: "algo" }], redeploy: true });
    expect(deploys()).toEqual(["algo", "algo"]);
  });

  it("flags going back to an older commit", async () => {
    const old = git(dirOf("algo"), "rev-parse", "HEAD");
    commit("algo", { a: "1" });
    await ship({ targets: [{ site: "algo" }] });
    const { text } = await call("plan", { targets: [{ site: "algo", revision: old }] });
    expect(text).toContain("takes commits off prod");
    expect(text).toMatch(/- \w+ change a/);
  });

  it("rehearses without uploading or writing the log", async () => {
    const { text } = await ship({ targets: [{ site: "all" }], rehearse: true });
    expect(text).toContain("rehearsed: nothing shipped");
    expect(deploys()).toEqual(["algo", "wiki", "site"]);
    expect(calls().filter((c) => c.includes("run deploy")).every((c) => c.endsWith("--dry-run"))).toBe(true);
    expect(cloudflare()).toEqual({});
    expect(ledger()).not.toContain("00000001");
  });

  it("says so when deployments.md has no table for a site", async () => {
    const { text } = await ship({ targets: [{ site: "wiki" }] });
    expect(text).toContain("add it by hand");
    expect(text).toContain("deployed wiki 00000001");
  });
});
