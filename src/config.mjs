// where things are, and what can be shipped. targets come from shippit-site/projects.json,
// so registering a project is all it takes to make it shippable
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {{ name: string, dir: string, url: string }} Target */

export const ROOT = resolve(process.env.SHIPPIT_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "../.."));
export const RUNS = join(ROOT, ".deploys");
export const LEDGER = join(ROOT, ".thinking/cross-cutting/deployments.md");
const REGISTRY = join(ROOT, "shippit-site/projects.json");

/**
 * ship order: projects first, site last, so the site never links to a dead host
 * @returns {Target[]}
 */
export function loadTargets() {
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8"));
  /** @type {Target[]} */
  const targets = registry.projects
    .filter((/** @type {{ dir?: string }} */ p) => p.dir)
    .map((/** @type {{ name: string, dir: string, url: string }} */ p) => ({
      name: p.name,
      dir: resolve(dirname(REGISTRY), p.dir),
      url: p.url,
    }));
  targets.push({ name: "site", dir: dirname(REGISTRY), url: registry.site.url });

  const seen = new Set();
  for (const { name } of targets) {
    // names end up in log paths
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`projects.json: bad project name "${name}"`);
    if (seen.has(name)) throw new Error(`projects.json: "${name}" is there twice`);
    seen.add(name);
  }
  return targets;
}
