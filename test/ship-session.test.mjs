import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { root, client, commit, call, ship, deploys } from "./harness.mjs";

describe("ship: session", () => {
  it("runs one at a time, and takes over a dead run's lock", async () => {
    mkdirSync(join(root, ".deploys"));
    const lock = join(root, ".deploys/lock");
    writeFileSync(lock, JSON.stringify({ id: "x", pid: process.pid }));
    expect((await ship({ targets: [{ site: "algo" }] })).text).toContain("one at a time");
    writeFileSync(lock, JSON.stringify({ id: "x", pid: 99999999 }));
    expect((await ship({ targets: [{ site: "algo" }] })).text).toMatch(/: shipped$/m);
  });

  it("finishes after the session that started it is gone", async () => {
    commit("algo", { "slow-test": "" });
    // killed while the test step is running, so the call never answers
    call("ship", { targets: [{ site: "algo" }] }).catch(() => {});
    const events = () => {
      const id = existsSync(join(root, ".deploys")) && readdirSync(join(root, ".deploys")).find((d) => d !== "lock");
      const path = join(root, ".deploys", id || "none", "events.jsonl");
      return existsSync(path) ? readFileSync(path, "utf8") : "";
    };
    await expect.poll(events, { timeout: 15_000 }).toContain('"step":"test"');
    const { pid } = /** @type {import("@modelcontextprotocol/client/stdio").StdioClientTransport} */ (client.transport);
    process.kill(pid ?? 0, "SIGKILL");
    expect(events()).not.toContain('"finished"');
    await expect.poll(events, { timeout: 15_000 }).toContain('"status":"shipped"');
    expect(deploys()).toEqual(["algo"]);
  });

  it("refuses unknown sites, repeats and option-like revisions", async () => {
    expect((await call("plan", { targets: [{ site: "mail" }] })).text).toContain('no site "mail"');
    expect((await call("plan", { targets: [{ site: "algo" }, { site: "algo" }] })).text).toContain("listed twice");
    expect((await call("plan", { targets: [{ site: "algo", revision: "--upload-pack=x" }] })).error).toBe(true);
  });
});
