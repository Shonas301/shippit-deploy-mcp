import { loadTargets } from "./config.mjs";
import { live } from "./cloudflare.mjs";
import { exec } from "./exec.mjs";
import { git, isAncestor, leftBehind, resolveRevision } from "./git.mjs";

/**
 * @typedef {{ site: string, revision: string }} Request
 * @typedef {{
 *   site: string, dir: string, url: string, revision: string, sha: string, subject: string,
 *   live: import("./cloudflare.mjs").Live | null,
 *   direction: "first" | "forward" | "back" | "same" | "unknown",
 *   commits: string[], action: "ship" | "skip", blockers: string[], notes: string[], checks: string[],
 * }} Item
 */

const CHECKS = ["typecheck", "lint", "test"];

/**
 * "all" fills in every site not named on its own. comes back in ship order
 * @param {Request[]} requests
 * @param {import("./config.mjs").Target[]} targets
 */
export function expand(requests, targets) {
  /** @type {Map<string, string>} */
  const named = new Map();
  for (const { site, revision } of requests) {
    if (site !== "all" && !targets.some((t) => t.name === site)) {
      throw new Error(`no site "${site}". one of: all, ${targets.map((t) => t.name).join(", ")}`);
    }
    if (named.has(site)) throw new Error(`"${site}" is listed twice`);
    named.set(site, revision);
  }
  return targets.flatMap((target) => {
    const revision = named.get(target.name) ?? named.get("all");
    return revision === undefined ? [] : [{ target, revision }];
  });
}

/**
 * read-only apart from a git fetch
 * @param {Request[]} requests
 * @param {{ redeploy?: boolean }} [opts]
 * @returns {Promise<Item[]>}
 */
export async function plan(requests, { redeploy = false } = {}) {
  const wanted = expand(requests, loadTargets());
  if (!wanted.length) throw new Error("nothing to ship");
  return Promise.all(wanted.map(({ target, revision }) => planOne(target, revision, redeploy)));
}

/**
 * @param {import("./config.mjs").Target} target
 * @param {string} revision
 * @param {boolean} redeploy
 * @returns {Promise<Item>}
 */
async function planOne(target, revision, redeploy) {
  const { name: site, dir, url } = target;
  try {
    const sha = await resolveRevision(dir, revision);
    const [subject, current, notes, pkg, toml] = await Promise.all([
      git(dir, "log", "-1", "--format=%s", sha),
      live(target),
      leftBehind(dir),
      git(dir, "show", `${sha}:package.json`).then(JSON.parse),
      git(dir, "show", `${sha}:wrangler.toml`),
    ]);
    const { direction, commits } = await compare(dir, current, sha);
    const action = direction === "same" && !redeploy ? "skip" : "ship";

    const blockers = [];
    // the tag and message are appended to this script, so wrangler has to be the last thing in it
    if (!/(^|\s)wrangler deploy$/.test(pkg.scripts?.deploy ?? "")) {
      blockers.push('package.json "deploy" has to end in "wrangler deploy"');
    }
    if (/^\[\[containers\]\]/m.test(toml) && (await exec("docker", ["info"], { cwd: dir, timeout: 15_000 })).code !== 0) {
      blockers.push("builds a container and docker isn't running");
    }
    if (direction === "back") notes.push("older than what is live: this takes commits off prod");
    if (direction === "unknown") notes.push("can't tell which commit is live, so no commit list");

    return {
      site, dir, url, revision, sha, subject, live: current, direction, commits, action, notes,
      blockers: action === "ship" ? blockers : [],
      checks: CHECKS.filter((c) => pkg.scripts?.[c]),
    };
  } catch (err) {
    throw new Error(`${site}: ${err instanceof Error ? err.message : err}`, { cause: err });
  }
}

/**
 * @param {string} dir
 * @param {import("./cloudflare.mjs").Live | null} current
 * @param {string} sha
 * @returns {Promise<Pick<Item, "direction" | "commits">>}
 */
async function compare(dir, current, sha) {
  if (!current) return { direction: "first", commits: [] };
  const from = current.commit;
  if (!from) return { direction: "unknown", commits: [] };
  if (from === sha) return { direction: "same", commits: [] };
  const log = async (/** @type {string} */ range) => (await git(dir, "log", "--format=%h %s", range)).split("\n").filter(Boolean);
  if (await isAncestor(dir, from, sha)) return { direction: "forward", commits: await log(`${from}..${sha}`) };
  if (await isAncestor(dir, sha, from)) return { direction: "back", commits: await log(`${sha}..${from}`) };
  // live came from a commit that never reached main
  return { direction: "unknown", commits: [] };
}
