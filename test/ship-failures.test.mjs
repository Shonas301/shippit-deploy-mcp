import { describe, expect, it } from "vitest";
import { commit, call, ship, cloudflare, deploys, ledger } from "./harness.mjs";

describe("ship: failures", () => {
  it("ships nothing when one site's checks fail", async () => {
    commit("wiki", { "fail-test": "" });
    const { text } = await ship({ targets: [{ site: "all" }] });
    expect(text).toContain("failed: nothing shipped");
    expect(text).toContain("wiki: test failed");
    expect(deploys()).toEqual([]);
    expect((await call("run", { log: "wiki-test" })).text).toContain("failed on purpose");
  });

  it("stops at a failed deploy and says what went out and what didn't", async () => {
    commit("wiki", { "fail-deploy": "" });
    const { text } = await ship({ targets: [{ site: "all" }] });
    expect(text).toContain("failed: part shipped");
    expect(text).toContain("deployed algo");
    expect(text).toContain("not attempted: site");
    expect(cloudflare().site).toBeUndefined();
  });

  it("records a version that went live even though wrangler failed", async () => {
    commit("algo", { "fail-after-upload": "" });
    const { text } = await ship({ targets: [{ site: "algo" }] });
    expect(text).toContain("failed: part shipped");
    expect(text).toContain("deployed algo 00000001");
    expect(text).toContain("the deploy failed but");
    expect(ledger()).toContain("`00000001`");
  });

  it("keeps the deploys and reports it when smoke fails", async () => {
    commit("site", { "fail-smoke": "" });
    const { text } = await ship({ targets: [{ site: "algo" }] });
    expect(text).toContain("shipped, with problems");
    expect(text).toContain("prod: smoke-4 failed");
  });
});
