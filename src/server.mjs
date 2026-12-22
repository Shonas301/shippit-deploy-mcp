#!/usr/bin/env node
// stdout is the protocol. anything for a person goes to stderr
import { spawn } from "node:child_process";
import { existsSync, openSync, closeSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { formatPlan, formatRun } from "./format.mjs";
import { plan } from "./plan.mjs";
import { lock, newRunId, passLock, readRun, record, runDir, runIds, unlock } from "./record.mjs";

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "runner.mjs");

const targets = z
  .array(
    z.object({
      site: z.string().describe('a name from shippit-site/projects.json, "site" for shippit.live itself, or "all"'),
      revision: z
        .string()
        .regex(/^[\w][\w./~^-]*$/)
        .default("main")
        .describe("sha, tag or branch in that site's repo. has to be on pushed main. main means origin/main"),
    }),
  )
  .min(1);

/** @param {string} text */
const say = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

/** @param {string} id @param {number} seconds */
async function settle(id, seconds) {
  const until = Date.now() + seconds * 1000;
  let run = readRun(id);
  while (run.status === "running" && Date.now() < until) {
    await sleep(500);
    run = readRun(id);
  }
  return run;
}

const server = new McpServer({ name: "shippit-deploy", version: "0.1.0" });

server.registerTool(
  "plan",
  {
    description: "what shipping these sites would do: live version, commits going out, what blocks it. changes nothing (it runs git fetch).",
    inputSchema: z.object({ targets: targets.default([{ site: "all", revision: "main" }]) }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async ({ targets }) => say(formatPlan(await plan(targets))),
);

server.registerTool(
  "ship",
  {
    description:
      "deploy one or more sites to production from the given revisions. checks every site first and ships none if one fails, " +
      "then deploys projects before the site, smokes prod and records it all. runs on its own; follow it with the run tool. " +
      "only call this when the user asked to ship.",
    inputSchema: z.object({
      targets,
      note: z.string().max(200).optional().describe("what this ships, for deployments.md. defaults to the commit subject"),
      rehearse: z.boolean().default(false).describe("run the checks and a wrangler dry run, upload nothing"),
      redeploy: z.boolean().default(false).describe("ship a site even if that commit is already live"),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  async ({ targets, note, rehearse, redeploy }) => {
    const id = newRunId();
    lock(id, process.pid);
    // from the moment the runner exists the lock is its own to release
    let handedOver = false;
    try {
      const items = await plan(targets, { redeploy: redeploy || rehearse });
      const blocked = items.flatMap((i) => i.blockers.map((b) => `${i.site}: ${b}`));
      if (blocked.length) throw new Error(`nothing shipped.\n${blocked.join("\n")}`);
      if (items.every((i) => i.action === "skip")) {
        unlock(id);
        return say(`nothing to ship.\n${formatPlan(items)}`);
      }

      record(id, "requested", { targets, items, note: note ?? null, rehearse, redeploy });
      const log = openSync(join(runDir(id), "runner.log"), "a", 0o600);
      const child = spawn(process.execPath, [RUNNER, id], { detached: true, stdio: ["ignore", log, log] });
      closeSync(log);
      if (!child.pid) throw new Error("the runner did not start");
      handedOver = true;
      passLock(id, child.pid);
      // written here, not by the runner: one that dies on its first line still reads as dead
      record(id, "started", { pid: child.pid });
      child.unref();
      const run = await settle(id, 5);
      return say(`${formatPlan(items)}\n\n${formatRun(run)}\n\nrecord: ${runDir(id)}`);
    } catch (err) {
      if (!handedOver) unlock(id);
      throw err;
    }
  },
);

server.registerTool(
  "run",
  {
    description: "where a run stands, step by step. waits for it to finish if asked. give log to read one step's output.",
    inputSchema: z.object({
      id: z.string().optional().describe("defaults to the latest"),
      wait: z.number().min(0).max(300).default(0).describe("seconds to wait for it to finish"),
      log: z.string().regex(/^[a-z0-9-]+$/).optional().describe('"<site>-<step>", e.g. "algo-test". returns the end of that log'),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ id = runIds()[0], wait, log }) => {
    if (!id) return say("no runs yet");
    const run = await settle(id, wait);
    if (!log) return say(formatRun(run));
    const path = join(runDir(id), `${log}.log`);
    if (!existsSync(path)) throw new Error(`no log ${path}`);
    return say(`${path}\n${readFileSync(path, "utf8").slice(-8000)}`);
  },
);

server.registerTool(
  "history",
  {
    description: "past runs, newest first: what was shipped, from which commit, and how it ended.",
    inputSchema: z.object({ site: z.string().optional(), limit: z.number().int().min(1).max(100).default(10) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ site, limit }) => {
    const runs = [];
    for (const id of runIds()) {
      if (runs.length === limit) break;
      const run = readRun(id);
      if (!site || run.items.some((i) => i.site === site)) runs.push(run);
    }
    if (!runs.length) return say("no runs yet");
    return say(
      runs
        .map((r) => {
          const what = r.items.filter((i) => i.action === "ship").map((i) => {
            const d = r.deployed.find((e) => e.site === i.site);
            return `${i.site}@${i.sha.slice(0, 7)}${d ? ` -> ${d.version.slice(0, 8)}` : ""}`;
          });
          return `${r.id}  ${r.status}  ${what.join(", ")}${r.note ? `  "${r.note}"` : ""}`;
        })
        .join("\n"),
    );
  },
);

await server.connect(new StdioServerTransport());
