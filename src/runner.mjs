#!/usr/bin/env node
// node src/runner.mjs <run id>. started by the server, detached: a session that closes mid-deploy
// leaves a version uploaded with no domain attached, so the run outlives whoever asked for it
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { live, liveVersion } from "./cloudflare.mjs";
import { LEDGER, loadTargets } from "./config.mjs";
import { exec } from "./exec.mjs";
import { checkout, commitOf } from "./git.mjs";
import { writeEntry } from "./ledger.mjs";
import { localTime, readRun, record, runDir, unlock } from "./record.mjs";

/** @typedef {import("./plan.mjs").Item} Item */

// prod can serve the old version for about a minute after a deploy
const TRIES = 4;
const RETRY_MS = Number(process.env.SHIPPIT_RETRY_MS ?? 20_000);

const id = process.argv[2];
const run = readRun(id);
const items = run.items.filter((i) => i.action === "ship");
const work = mkdtempSync(join(tmpdir(), `shippit-${id}-`));

/**
 * @param {string} site
 * @param {string} step
 * @param {(log: string) => Promise<{ code: number }>} fn
 */
async function step(site, step, fn) {
  const log = join(runDir(id), `${site}-${step}.log`);
  const start = Date.now();
  record(id, "step-start", { site, step, log });
  const { code } = await fn(log);
  record(id, "step-end", { site, step, ok: code === 0, code, ms: Date.now() - start });
  if (code !== 0) throw new Error(`${site}: ${step} failed (exit ${code}). log: ${log}`);
}

/** @param {string} message */
const problem = (message) => record(id, "problem", { message });

/** @param {unknown} err */
const text = (err) => (err instanceof Error ? err.message : String(err));

/** @param {string} site */
const copy = (site) => join(work, site);

/** @param {{ site: string, dir: string, sha: string, checks: string[] }} item */
async function prepare({ site, dir, sha, checks }) {
  await step(site, "checkout", (log) => checkout(dir, sha, copy(site), log));
  await step(site, "install", (log) => exec("pnpm", ["install", "--frozen-lockfile"], { cwd: copy(site), log }));
  for (const check of checks) await step(site, check, (log) => exec("pnpm", ["run", check], { cwd: copy(site), log }));
}

/** @param {Item} item */
async function deploy(item) {
  const { site, sha } = item;
  const cwd = copy(site);
  const args = ["run", "deploy", "--tag", sha.slice(0, 12), "--message", `${id} ${sha}`];
  if (run.rehearse) {
    await step(site, "deploy-dry-run", (log) => exec("pnpm", [...args, "--dry-run"], { cwd, log }));
    return;
  }

  const before = await liveVersion(cwd);
  if (before?.version !== item.live?.version) {
    throw new Error(`${site}: ${before?.version ?? "nothing"} is live, the plan saw ${item.live?.version ?? "nothing"}. someone else deployed; plan again`);
  }

  const output = join(work, `${site}.ndjson`);
  try {
    await step(site, "deploy", (log) => exec("pnpm", args, { cwd, log, env: { WRANGLER_OUTPUT_FILE_PATH: output } }));
  } catch (err) {
    // wrangler can fail after the upload. say so, it is live or close to it
    const after = await liveVersion(cwd).catch((e) => (problem(`${site}: could not read what is live: ${text(e)}`), before));
    if (after && after.version !== before?.version) {
      problem(`${site}: the deploy failed but ${after.version} is live. domain or container may be missing, ship it again with redeploy`);
      finishDeploy(item, after.version, before?.version ?? null);
    }
    throw err;
  }
  const version = uploaded(output);
  finishDeploy(item, version, before?.version ?? null);

  for (let i = 1; ; i++) {
    const now = await liveVersion(cwd);
    if (now?.version === version) return;
    if (i === TRIES) throw new Error(`${site}: deployed ${version} but cloudflare says ${now?.version} is live`);
    await sleep(RETRY_MS);
  }
}

/** @param {string} output */
function uploaded(output) {
  const lines = existsSync(output) ? readFileSync(output, "utf8").split("\n").filter(Boolean) : [];
  const version = lines.map((l) => JSON.parse(l)).findLast((e) => e.type === "deploy")?.version_id;
  if (!version) throw new Error("wrangler exited 0 without reporting a version id");
  return version;
}

/** @param {Item} item @param {string} version @param {string | null} previous */
function finishDeploy({ site, sha, url, subject }, version, previous) {
  const at = localTime();
  record(id, "deployed", { site, version, sha, previous });
  try {
    writeEntry(LEDGER, { site, host: new URL(url).host, version, sha, when: at, what: run.note ?? subject });
    record(id, "ledger", { site, path: LEDGER });
  } catch (err) {
    problem(`${site}: not written to deployments.md, add it by hand: ${text(err)}`);
  }
}

/** @param {string} name @param {(log: string) => Promise<{ code: number }>} fn */
async function check(name, fn) {
  for (let i = 1; ; i++) {
    try {
      return await step("prod", i === 1 ? name : `${name}-${i}`, fn);
    } catch (err) {
      if (i === TRIES) {
        problem(text(err));
        return;
      }
      await sleep(RETRY_MS);
    }
  }
}

/** the smoke suite runs from the site that is live, whose registry is what prod links to */
async function smokeSource() {
  if (items.some((i) => i.site === "site")) return null;
  const target = loadTargets().find((t) => t.name === "site");
  if (!target) throw new Error("no site target");
  const sha = (await live(target))?.commit ?? (await commitOf(target.dir, "refs/remotes/origin/main"));
  if (!sha) throw new Error("no site commit to run smoke from");
  return { site: "site", dir: target.dir, sha, checks: [] };
}

async function main() {
  const smoke = run.rehearse ? null : await smokeSource();

  // everything has to pass before anything ships. each repo has its own copy, so they can go side by side
  const ready = await Promise.allSettled([...items, ...(smoke ? [smoke] : [])].map(prepare));
  const failed = ready.filter((r) => r.status === "rejected");
  if (failed.length) {
    for (const f of failed) problem(text(f.reason));
    return "failed: nothing shipped";
  }

  /** @type {Item[]} */
  const shipped = [];
  let stopped = false;
  for (const item of items) {
    try {
      await deploy(item);
      shipped.push(item);
    } catch (err) {
      problem(text(err));
      stopped = true;
      const rest = items.slice(items.indexOf(item) + 1).map((i) => i.site);
      if (rest.length) problem(`stopped there. not attempted: ${rest.join(", ")}`);
      break;
    }
  }
  if (run.rehearse) return stopped ? "failed: rehearsal" : "rehearsed: nothing shipped";
  if (!readRun(id).deployed.length) return "failed: nothing shipped";

  for (const { site, url } of shipped) {
    await check(`probe-${site}`, (log) => exec("curl", ["-sS", "-f", "-L", "-o", "/dev/null", "-w", "%{http_code} %{url_effective}\n", "--max-time", "20", url], { cwd: work, log }));
  }
  await check("smoke", (log) => exec("pnpm", ["smoke", "--base", "prod"], { cwd: copy("site"), log }));
  if (stopped) return "failed: part shipped";
  return readRun(id).problems.length ? "shipped, with problems" : "shipped";
}

let status = "failed";
try {
  status = await main();
} catch (err) {
  console.error(err);
  problem(text(err));
} finally {
  rmSync(work, { recursive: true, force: true });
  record(id, "finished", { status });
  unlock(id);
}
process.exitCode = /^(shipped|rehearsed: nothing shipped)$/.test(status) ? 0 : 1;
