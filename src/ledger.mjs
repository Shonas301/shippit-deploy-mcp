// keeps .thinking/cross-cutting/deployments.md the way its "adding one" section asks:
// a row on top of the repo's table, and its line under live
import { readFileSync, renameSync, writeFileSync } from "node:fs";

/** @typedef {{ site: string, host: string, version: string, sha: string, when: string, what: string }} Entry */

const HASH = /^[0-9a-f]{7,40}$/;

/** @param {string} text @param {string} version */
export function liveCommit(text, version) {
  const section = text.split(/^## /m).find((s) => s.startsWith("live")) ?? "";
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((c) => c.trim().replaceAll("`", ""));
    if (cells.length > 4 && cells[2].length >= 8 && version.startsWith(cells[2]) && HASH.test(cells[3])) return cells[3];
  }
  return null;
}

/**
 * throws rather than guess when the file isn't laid out as expected
 * @param {string} text
 * @param {Entry} entry
 */
export function addEntry(text, { site, host, version, sha, when, what }) {
  const lines = text.split("\n");
  const v = version.slice(0, 8);
  const c = sha.slice(0, 7);
  const cell = what.replaceAll("|", "/").replace(/\s+/g, " ").trim();

  const heading = lines.indexOf(`### ${site}`);
  const rule = lines.findIndex((l, i) => i > heading && /^\|[-|\s]+\|$/.test(l));
  const next = lines.findIndex((l, i) => i > heading && /^#{1,3} /.test(l));
  if (heading < 0 || rule < 0 || (next >= 0 && rule > next)) throw new Error(`deployments.md: no table under "### ${site}"`);

  const title = lines.findIndex((l) => /^## live\b/.test(l));
  const current = lines.findIndex((l, i) => i > title && l.startsWith(`| \`${host}\` |`));
  if (title < 0 || current < 0 || current > heading) throw new Error(`deployments.md: no live line for ${host}`);

  lines[title] = `## live (${when.slice(0, 10)})`;
  lines[current] = `| \`${host}\` | \`${v}\` | \`${c}\` | ${when} |`;
  lines.splice(rule + 1, 0, `| ${when} | \`${v}\` | \`${c}\` | ${cell} |`);
  return lines.join("\n");
}

/** @param {string} path @param {Entry} entry */
export function writeEntry(path, entry) {
  const next = addEntry(readFileSync(path, "utf8"), entry);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, next);
  renameSync(tmp, path);
}
