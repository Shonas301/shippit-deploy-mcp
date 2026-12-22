import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { root, git, dirOf, commit, call, ship, cloudflare, calls, deploys, ledger } from "./harness.mjs";

describe("ship: happy", () => {
  it("ships one site from pushed main, tags it, and records it", async () => {
    const sha = commit("algo", { a: "1" });
    const { text } = await ship({ targets: [{ site: "algo" }], note: "first algo" });
    expect(text).toMatch(/: shipped$/m);
    expect(deploys()).toEqual(["algo"]);
    expect(cloudflare().algo.tag).toBe(sha.slice(0, 12));
    expect(cloudflare().algo.message).toContain(sha);
    expect(calls()).toContain("site smoke --base prod");
    expect(ledger()).toMatch(new RegExp(`\`00000001\` \\| \`${sha.slice(0, 7)}\` \\| first algo`));
    expect((await call("history", { site: "algo" })).text).toContain(`algo@${sha.slice(0, 7)} -> 00000001`);
    expect(existsSync(join(root, ".deploys/lock"))).toBe(false);
  });

  it("ships any combination, projects before the site, each from its own revision", async () => {
    const old = git(dirOf("wiki"), "rev-parse", "HEAD");
    commit("wiki", { a: "1" });
    await ship({ targets: [{ site: "site" }, { site: "wiki", revision: old }, { site: "algo" }] });
    expect(deploys()).toEqual(["algo", "wiki", "site"]);
    expect(cloudflare().wiki.tag).toBe(old.slice(0, 12));
  });

  it("builds the commit, not the working tree", async () => {
    writeFileSync(join(dirOf("algo"), "fail-test"), "");
    const { text } = await call("plan", { targets: [{ site: "algo" }] });
    expect(text).toContain("1 uncommitted file(s) won't ship");
    expect((await ship({ targets: [{ site: "algo" }] })).text).toMatch(/: shipped$/m);
  });

  it("refuses a commit that is not on pushed main", async () => {
    const sha = commit("algo", { a: "1" }, { push: false });
    const res = await ship({ targets: [{ site: "algo", revision: sha }] });
    expect(res.error).toBe(true);
    expect(res.text).toContain("not on origin/main");
    expect((await call("plan", { targets: [{ site: "algo" }] })).text).toContain("1 commit(s) on local main are not pushed");
    git(dirOf("algo"), "push", "-q", "origin", "HEAD:refs/heads/feature");
    expect((await ship({ targets: [{ site: "algo", revision: "feature" }] })).text).toContain("not on origin/main");
    expect(deploys()).toEqual([]);
  });
});
