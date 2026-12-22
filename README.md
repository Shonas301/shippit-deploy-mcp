# shippit-deploy-mcp

an mcp server that ships shippit.live: any combination of sites, each from its own revision, with a
record of everything it did. local, over stdio. it uses this machine's git, pnpm and wrangler login.

## tools

- `plan`: live version, commits going out, what blocks it. changes nothing
- `ship`: `{ "targets": [{ "site": "algo" }, { "site": "wiki", "revision": "987a6e2" }] }`.
  `revision` defaults to `main`; `"site": "all"` takes every site not named on its own
  - `note`: the "what" column in `deployments.md`. defaults to the commit subject
  - `rehearse`: the checks and a wrangler dry run, nothing uploaded
  - `redeploy`: ship a commit that is already live, e.g. to attach a domain that didn't take
- `run`: one run, step by step. `wait` for it, or read one step's `log`
- `history`: past runs

sites come from `shippit-site/projects.json`. a registered project needs nothing here.

## what a ship does

1. resolves every revision after a fetch. a commit that isn't on `origin/main` is refused: merge and push first.
   `main` means `origin/main`
2. clones each repo at that commit into a temp dir. the working tree is never built or touched
3. frozen install, typecheck, lint, test, all repos side by side. one failure and nothing ships
4. deploys one at a time, projects before the site, with each repo's own `pnpm run deploy`. stops at the first failure,
   or if someone else deployed since the plan
5. fetches each host and runs `pnpm smoke --base prod`, with retries for rollout lag

one run at a time across sessions. the runner is its own process, so closing the session doesn't cut a deploy off.

there is no rollback tool: ship the older commit. it goes through the same checks and the plan says it is going back.
a container keeps serving its old image for a few minutes after either.

## the record

- `../.deploys/<run>/events.jsonl`: append-only, everything the run did. one `.log` per step beside it
- cloudflare: every version is tagged with its commit, and its message has the run id and full sha
- `../.thinking/cross-cutting/deployments.md`: the live line and a row on the repo's table

## setup

    pnpm install

`../.mcp.json` registers it for sessions opened in `shippit/`. `SHIPPIT_ROOT` points it at another directory.

    pnpm test        # the real server and runner against throwaway git repos. only pnpm is faked
    pnpm lint
    pnpm typecheck
