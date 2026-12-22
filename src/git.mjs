import { exec, must } from "./exec.mjs";

const MAIN = "refs/remotes/origin/main";
// fail instead of waiting on a password nobody can type
const ENV = { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" };

/** @param {string} dir @param {string[]} args */
export const git = (dir, ...args) => must("git", args, { cwd: dir, env: ENV, timeout: 120_000 });

/** @param {string} dir @param {string} rev */
export async function commitOf(dir, rev) {
  const res = await exec("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], { cwd: dir });
  return res.code === 0 ? res.stdout.trim() : null;
}

/** @param {string} dir @param {string} a @param {string} b */
export async function isAncestor(dir, a, b) {
  const res = await exec("git", ["merge-base", "--is-ancestor", a, b], { cwd: dir });
  if (res.code > 1) throw new Error(`git merge-base failed in ${dir}: ${res.stderr}`);
  return res.code === 0;
}

/**
 * a revision ships only if it is on pushed main. "main" means origin/main, not the local branch
 * @param {string} dir
 * @param {string} revision
 */
export async function resolveRevision(dir, revision) {
  await git(dir, "fetch", "--quiet", "origin");
  const sha = revision === "main" ? await commitOf(dir, MAIN) : ((await commitOf(dir, revision)) ?? (await commitOf(dir, `origin/${revision}`)));
  if (!sha) throw new Error(`no commit "${revision}" in ${dir}`);
  if (!(await isAncestor(dir, sha, MAIN))) {
    throw new Error(`${revision} (${sha.slice(0, 7)}) is not on origin/main. merge to main and push, then ship`);
  }
  return sha;
}

/**
 * what sits in the checkout and won't ship
 * @param {string} dir
 */
export async function leftBehind(dir) {
  const notes = [];
  const dirty = (await git(dir, "status", "--porcelain")).split("\n").filter(Boolean).length;
  if (dirty) notes.push(`${dirty} uncommitted file(s) won't ship`);
  if (await commitOf(dir, "refs/heads/main")) {
    const ahead = Number(await git(dir, "rev-list", "--count", `${MAIN}..refs/heads/main`));
    if (ahead) notes.push(`${ahead} commit(s) on local main are not pushed and won't ship`);
  }
  return notes;
}

/**
 * a clean copy at one commit. the working checkout is never touched or read
 * @param {string} dir @param {string} sha @param {string} dest @param {string} log
 */
export async function checkout(dir, sha, dest, log) {
  const clone = await exec("git", ["clone", "--quiet", "--shared", "--no-checkout", dir, dest], { cwd: dir, log });
  if (clone.code !== 0) return clone;
  return exec("git", ["checkout", "--quiet", "--detach", sha], { cwd: dest, log });
}
