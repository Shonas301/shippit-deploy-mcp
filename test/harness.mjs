// the real server over stdio and the real runner, against real git repos. only pnpm is fake.
// the ship tests are split over files so they run side by side; each file gets its own copy of this
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, beforeEach } from "vitest";
import { LEDGER } from "./ledger-sample.mjs";

const REPO = resolve(import.meta.dirname, "..");
/** @type {string} */ export let root;
/** @type {Client} */ export let client;
/** @type {import("node:http").Server} */ let web;

/** @param {string} dir @param {string[]} args */
export const git = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** @param {string} site */
export const dirOf = (site) => join(root, `shippit-${site}`);

/** @param {string} site @param {Record<string, string>} files @param {{ push?: boolean }} [opts] */
export function commit(site, files, { push = true } = {}) {
  const dir = dirOf(site);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `change ${Object.keys(files).join(" ")}`);
  if (push) git(dir, "push", "-q", "origin", "HEAD");
  return git(dir, "rev-parse", "HEAD");
}

/** @param {string} name @param {Record<string, unknown>} args */
export async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = /** @type {{ text: string }[]} */ (res.content)[0].text;
  return { text, error: res.isError === true };
}

/** @param {Record<string, unknown>} args */
export async function ship(args) {
  const first = await call("ship", args);
  if (first.error || !first.text.includes("record:")) return first;
  return call("run", { wait: 20 });
}

export const cloudflare = () => JSON.parse(readFileSync(join(root, "cf.json"), "utf8"));
export const calls = () => (existsSync(join(root, "cf.json.calls")) ? readFileSync(join(root, "cf.json.calls"), "utf8").split("\n") : []);
export const deploys = () => calls().filter((c) => c.includes("run deploy")).map((c) => c.split(" ")[0]);
export const ledger = () => readFileSync(join(root, ".thinking/cross-cutting/deployments.md"), "utf8");

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "shippit-test-")));
  web = createServer((_, res) => res.end("ok"));
  await new Promise((done) => web.listen(0, "127.0.0.1", () => done(null)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (web.address());
  const url = `http://127.0.0.1:${port}`;

  mkdirSync(join(root, "bin"));
  copyFileSync(join(REPO, "test/fake-pnpm.mjs"), join(root, "bin/pnpm"));
  chmodSync(join(root, "bin/pnpm"), 0o755);
  writeFileSync(join(root, "cf.json"), "{}");
  mkdirSync(join(root, ".thinking/cross-cutting"), { recursive: true });
  writeFileSync(join(root, ".thinking/cross-cutting/deployments.md"), LEDGER.replaceAll("algo.shippit.live", `127.0.0.1:${port}`));

  for (const site of ["site", "algo", "wiki"]) {
    git(root, "init", "-q", "--bare", "-b", "main", `${site}.git`);
    git(root, "clone", "-q", join(root, `${site}.git`), dirOf(site));
    git(dirOf(site), "checkout", "-q", "-B", "main");
    commit(site, {
      "package.json": JSON.stringify({ scripts: { test: "x", lint: "x", deploy: "pnpm test && wrangler deploy" } }),
      "wrangler.toml": `name = "${site}"\n`,
      "projects.json": JSON.stringify({
        site: { url: "https://shippit.live" },
        projects: ["algo", "wiki"].map((name) => ({ name, url, dir: `../shippit-${name}` })),
      }),
    });
  }

  client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(REPO, "src/server.mjs")],
      env: {
        PATH: `${join(root, "bin")}:${process.env.PATH}`, HOME: process.env.HOME ?? "",
        SHIPPIT_ROOT: root, FAKE_STATE: join(root, "cf.json"), SHIPPIT_RETRY_MS: "10",
      },
    }),
  );
});

afterEach(async () => {
  await client.close();
  web.close();
  rmSync(root, { recursive: true, force: true });
});
