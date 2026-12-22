// one directory per run under .deploys/. events.jsonl is append-only and is the record:
// everything shown about a run is worked out from it
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { RUNS } from "./config.mjs";

const LOCK = join(RUNS, "lock");
const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

/**
 * @typedef {{ at: string, type: string, [key: string]: any }} Event
 * @typedef {{ site: string, step: string, state: "running" | "ok" | "failed", ms?: number, log: string }} Step
 * @typedef {{
 *   id: string, status: string, rehearse: boolean, note: string | null, startedAt: string, finishedAt: string | null,
 *   items: import("./plan.mjs").Item[], steps: Step[], deployed: Event[], problems: string[],
 * }} Run
 */

/** @param {Date} [d] local time, minutes, as deployments.md writes it */
export function localTime(d = new Date()) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function newRunId() {
  const now = new Date();
  const stamp = localTime(now).replace(/[-:]/g, "").replace(" ", "-");
  return `${stamp}${String(now.getSeconds()).padStart(2, "0")}-${randomBytes(2).toString("hex")}`;
}

/** @param {string} id */
export function runDir(id) {
  if (!RUN_ID.test(id)) throw new Error(`"${id}" is not a run id`);
  return join(RUNS, id);
}

/** @param {string} id @param {string} type @param {Record<string, unknown>} [data] */
export function record(id, type, data = {}) {
  mkdirSync(runDir(id), { recursive: true, mode: 0o700 });
  appendFileSync(join(runDir(id), "events.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), type, ...data })}\n`, { mode: 0o600 });
}

export function runIds() {
  if (!existsSync(RUNS)) return [];
  return readdirSync(RUNS).filter((d) => RUN_ID.test(d)).sort().reverse();
}

/** @param {string} id @returns {Run} */
export function readRun(id) {
  const path = join(runDir(id), "events.jsonl");
  if (!existsSync(path)) throw new Error(`no run ${id}`);
  const events = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return reduce(id, events, alive);
}

/**
 * @param {string} id
 * @param {Event[]} events
 * @param {(pid: number) => boolean} isAlive
 * @returns {Run}
 */
export function reduce(id, events, isAlive) {
  /** @type {Run} */
  const run = {
    id, status: "running", rehearse: false, note: null, startedAt: events[0]?.at ?? "", finishedAt: null,
    items: [], steps: [], deployed: [], problems: [],
  };
  let pid = 0;
  for (const e of events) {
    if (e.type === "requested") Object.assign(run, { items: e.items, rehearse: e.rehearse, note: e.note });
    else if (e.type === "started") pid = e.pid;
    else if (e.type === "step-start") run.steps.push({ site: e.site, step: e.step, state: "running", log: e.log });
    else if (e.type === "step-end") {
      const step = run.steps.findLast((s) => s.site === e.site && s.step === e.step);
      if (step) Object.assign(step, { state: e.ok ? "ok" : "failed", ms: e.ms });
    } else if (e.type === "deployed") run.deployed.push(e);
    else if (e.type === "problem") run.problems.push(e.message);
    else if (e.type === "finished") Object.assign(run, { status: e.status, finishedAt: e.at });
  }
  if (!run.finishedAt && pid && !isAlive(pid)) {
    run.status = "interrupted";
    run.problems.push("the runner died before it finished. run plan to see what is live before shipping again");
  }
  return run;
}

/** @param {number} pid */
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it is there, just not ours
    return /** @type {NodeJS.ErrnoException} */ (err).code === "EPERM";
  }
}

/** one run at a time, across every session. @param {string} id @param {number} pid */
export function lock(id, pid) {
  mkdirSync(RUNS, { recursive: true, mode: 0o700 });
  const body = JSON.stringify({ id, pid });
  try {
    writeFileSync(LOCK, body, { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== "EEXIST") throw err;
    const held = JSON.parse(readFileSync(LOCK, "utf8"));
    if (alive(held.pid)) throw new Error(`run ${held.id} is still going (pid ${held.pid}). one at a time`, { cause: err });
    rmSync(LOCK);
    writeFileSync(LOCK, body, { flag: "wx", mode: 0o600 });
  }
}

/** hands the lock from the server to the runner it started. @param {string} id @param {number} pid */
export function passLock(id, pid) {
  writeFileSync(LOCK, JSON.stringify({ id, pid }), { mode: 0o600 });
}

/** @param {string} id */
export function unlock(id) {
  if (existsSync(LOCK) && JSON.parse(readFileSync(LOCK, "utf8")).id === id) rmSync(LOCK);
}
