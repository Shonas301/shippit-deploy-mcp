#!/usr/bin/env node
// stands in for pnpm + wrangler + cloudflare. "cloudflare" is a json file.
// a committed file named fail-<script> makes that script fail in that repo, slow-<script> makes it take 2s
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const state = process.env.FAKE_STATE ?? "";
const args = process.argv.slice(2);
const cf = JSON.parse(readFileSync(state, "utf8"));
const save = () => writeFileSync(state, JSON.stringify(cf));
const worker = readFileSync("wrangler.toml", "utf8").match(/name = "(.+)"/)?.[1] ?? "";

appendFileSync(`${state}.calls`, `${worker} ${args.join(" ")}\n`);

if (args[0] === "run" && existsSync(`slow-${args[1]}`)) await new Promise((done) => setTimeout(done, 2000));

if (args[0] === "exec") {
  const mine = cf[worker];
  if (args[2] === "deployments") {
    if (!mine) {
      console.error("This Worker does not exist on your account. [code: 10007]");
      process.exit(1);
    }
    console.log(JSON.stringify({ created_on: "2026-12-22T00:00:00Z", versions: [{ version_id: mine.version, percentage: 100 }] }));
  } else console.log(JSON.stringify({ id: mine.version, annotations: mine.tag ? { "workers/tag": mine.tag } : {} }));
} else if (args[0] === "run" && args[1] === "deploy") {
  if (!args.includes("--dry-run")) {
    const n = (cf.count = (cf.count ?? 0) + 1);
    const version = `${String(n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;
    if (!existsSync("fail-deploy")) {
      cf[worker] = { version, tag: args[args.indexOf("--tag") + 1], message: args[args.indexOf("--message") + 1] };
      save();
      writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH ?? "", `${JSON.stringify({ type: "deploy", version_id: version })}\n`);
    }
    if (existsSync("fail-after-upload")) process.exit(1);
  }
  if (existsSync("fail-deploy")) process.exit(1);
} else if (existsSync(`fail-${args[0] === "run" ? args[1] : args[0]}`)) {
  console.error("failed on purpose");
  process.exit(1);
}
