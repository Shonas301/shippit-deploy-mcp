import { describe, expect, it } from "vitest";
import { newRunId, reduce, runDir } from "../src/record.mjs";

const at = "2026-12-22T00:00:00Z";

describe("run record", () => {
  it("calls a run interrupted when its runner is gone", () => {
    const events = [{ at, type: "started", pid: 1234 }, { at, type: "step-start", site: "algo", step: "deploy", log: "x" }];
    expect(reduce("r", events, () => true).status).toBe("running");
    const dead = reduce("r", events, () => false);
    expect(dead.status).toBe("interrupted");
    expect(dead.steps[0].state).toBe("running");
    expect(reduce("r", [...events, { at, type: "finished", status: "shipped" }], () => false).status).toBe("shipped");
  });

  it("only takes its own ids as paths", () => {
    expect(runDir(newRunId())).toMatch(/\.deploys/);
    expect(() => runDir("../../etc")).toThrow(/not a run id/);
  });
});
