import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";

const TIMEOUT_MS = 20 * 60_000;

/** @typedef {{ code: number, stdout: string, stderr: string }} Result */

/**
 * never throws on a non-zero exit, the caller decides what that means. no shell, so arguments stay arguments
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd: string, log?: string, env?: Record<string, string>, timeout?: number }} opts
 * @returns {Promise<Result>}
 */
export async function exec(cmd, args, { cwd, log, env = {}, timeout = TIMEOUT_MS }) {
  const file = log ? createWriteStream(log, { flags: "a", mode: 0o600 }) : null;
  file?.write(`$ ${cmd} ${args.join(" ")}\n`);
  let stdout = "";
  let stderr = "";

  const code = await new Promise((done) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      // own group, so a timeout takes the grandchildren too
      detached: true,
    });
    const timer = setTimeout(() => {
      stderr += `\ntimed out after ${timeout} ms`;
      file?.write(`\ntimed out after ${timeout} ms\n`);
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch (err) {
        console.error(`exec: could not kill ${cmd}:`, err);
      }
    }, timeout);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      file?.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      file?.write(chunk);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      stderr += String(err);
      file?.write(`${err}\n`);
      done(127);
    });
    child.on("close", (exit) => {
      clearTimeout(timer);
      done(exit ?? 1);
    });
  });

  if (file) {
    file.end();
    await finished(file);
  }
  return { code, stdout, stderr };
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {Parameters<typeof exec>[2]} opts
 */
export async function must(cmd, args, opts) {
  const res = await exec(cmd, args, opts);
  if (res.code !== 0) {
    const why = (res.stderr.trim() || res.stdout.trim()).slice(-1500);
    throw new Error(`${cmd} ${args.join(" ")} exited ${res.code} in ${opts.cwd}\n${why}`);
  }
  return res.stdout.trim();
}
