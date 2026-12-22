import { readFileSync } from "node:fs";
import { LEDGER } from "./config.mjs";
import { exec } from "./exec.mjs";
import { commitOf } from "./git.mjs";
import { liveCommit } from "./ledger.mjs";

/** @typedef {{ version: string, since: string, commit: string | null }} Live */

/** @param {string} dir @param {string[]} args */
async function wrangler(dir, ...args) {
  const res = await exec("pnpm", ["exec", "wrangler", ...args, "--json"], { cwd: dir, timeout: 60_000 });
  const out = res.stdout + res.stderr;
  if (res.code !== 0) {
    // 10007: no worker by that name yet
    if (/code: 10007|does not exist/i.test(out)) return null;
    throw new Error(`wrangler ${args.join(" ")} failed in ${dir}\n${out.trim().slice(-1000)}`);
  }
  return JSON.parse(res.stdout.slice(res.stdout.indexOf("{")));
}

/**
 * the version taking traffic. null before the first deploy
 * @param {string} dir
 * @returns {Promise<{ version: string, since: string } | null>}
 */
export async function liveVersion(dir) {
  const status = await wrangler(dir, "deployments", "status");
  if (!status) return null;
  const [top] = [...status.versions].sort((a, b) => b.percentage - a.percentage);
  return { version: top.version_id, since: status.created_on };
}

/**
 * the commit is the tag this server puts on every version. versions from before it are looked up in deployments.md
 * @param {import("./config.mjs").Target} target
 * @returns {Promise<Live | null>}
 */
export async function live({ dir }) {
  const now = await liveVersion(dir);
  if (!now) return null;
  const view = await wrangler(dir, "versions", "view", now.version);
  const tag = view?.annotations?.["workers/tag"];
  const short = /^[0-9a-f]{12}$/.test(tag ?? "") ? tag : ledgerCommit(now.version);
  return { ...now, commit: short ? await commitOf(dir, short) : null };
}

/** @param {string} version */
function ledgerCommit(version) {
  try {
    return liveCommit(readFileSync(LEDGER, "utf8"), version);
  } catch (err) {
    console.error("cloudflare: could not read deployments.md:", err);
    return null;
  }
}
