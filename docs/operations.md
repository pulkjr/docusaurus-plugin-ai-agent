# Operations

This page is for the platform and support teams that run the docs site. It covers deploying, rolling back, the kill switch, the smoke check, common questions and who to call. For server configuration see [Deployment](deployment.md). For what the tool stores and sends, see the [threat model](security/threat-model.md).

## Who runs this

Fill this in before go-live.

| Role                             | Who and how to reach them                          |
| -------------------------------- | -------------------------------------------------- |
| Service owner                    | `<fill in>`                                        |
| Docs content owner (`docsOwner`) | `<fill in>`                                        |
| Hosting team (IIS or Apache)     | `<fill in>`                                        |
| LLM proxy team                   | `<fill in>`                                        |
| Security contact                 | `<fill in>`                                        |
| On-call rota                     | `<fill in: link to the rota and the paging steps>` |

## What runs where

- **The site** is static files. One build is deployed to every environment. There is no server component.
- **Per-environment settings** are two JSON files on each web server, outside the deployed folder: `<baseUrl>_env/ai-agent.env.json` and `<baseUrl>_env/ai-agent.services.json`. See [Deployment](deployment.md#the-environment-file).
- **The AI agent** runs in each user's browser and calls the LLM proxy directly with the user's own API key. The site and the web server never see the key.
- **Records** (incidents, work-log runs, chats, the key) live in each user's browser. They are working notes, not the system of record. Your ITSM tool is the record.

## Deploy

The release process is one artifact for every environment.

1. Build the docs site with a full git clone (`fetch-depth: 0`), so that each doc records its last commit. See [Build with a full git clone](deployment.md#build-with-a-full-git-clone).
2. Check that the build summary does not say "commit not recorded: shallow clone". The build also prints an `[ai-agent] docs ownership and review` block (default owners, overdue reviews, unresolved `include::` steps). It never fails the build. Read it.
3. Generate the CSP header from the build and put it in the server config. See [Content-Security-Policy](deployment.md#content-security-policy).
4. Copy the build to the server in the order in [Deploying index updates](#deploying-index-updates). Do not delete old hashed index files.
5. If the environment file changed, validate it first with `validate-env` and then put it in place. It is independent of the build.
6. Run the [smoke check](#smoke-check) against the live URL. Do not call the deploy done until it prints no `FAIL`.
7. Open `/about` and check the plugin version, Git SHA and build time against what you meant to deploy.

## Rollback

The build and the environment file are independent, so rolling back means redeploying the previous artifact. Nothing else changes.

1. Redeploy the previous build, in the same order as a deploy (hashed `ai-agent/` files first, `ai-agent/index.json` last).
2. Leave the environment file alone, unless the problem is in it. Roll that back by putting the previous file back. Keep copies of the previous files **outside** the `_env` folder, because everything in `_env` is served to the public.
3. Run the [smoke check](#smoke-check).

What users see:

- Open tabs notice that the index version changed and show "Docs updated. Reload". Old hashed index files are still on the server if you have not pruned them (keep at least 3 sets), so a tab that was in the middle of loading is not affected. If they are gone, the tab re-reads the pointer once and carries on.
- Browser records are not affected. They are saved with a schema version. A record written by a newer plugin version still loads in an older one, and saving it keeps the fields the older version does not know. See [Consuming the plugin](consuming.md#upgrade-and-roll-back).
- A rollback does not undo an environment-file change, and an environment-file change does not need a rollback of the build.

## Kill switch

To turn off every AI feature in one environment, without a deploy, edit that server's `ai-agent.env.json`:

```json
{
  "schema": "ai-agent.env/v1",
  "ai": {
    "enabled": false,
    "message": "AI help is switched off while we look at a problem. Search and runbooks still work."
  }
}
```

- `ai.enabled: false` turns AI off. A missing, invalid or unreachable file, and a plugin older than `minPluginVersion`, do the same.
- `ai.message` (up to 500 characters) shows as a notice on every page. You can also use it with AI on, for example "LLM proxy maintenance until 14:00 UTC". Set it to `null` to remove it.
- Search, the work log, incident mode and the after-action report keep working. `/about` states why AI is off.
- The file is read once per page load, with `no-cache`. A change takes effect **on the next page load**. A tab that is already open keeps its settings until the user reloads it.
- The switch does not revoke anybody's API key. Keys are managed in the LLM proxy. If a key is exposed, the proxy team must lock or revoke it.
- To switch AI back on, restore the file and validate it (`validate-env`). Run the smoke check.

If the web server serves a cached copy of the file, the switch will not work. The smoke check tests that the file is served with `no-cache`.

## Smoke check

After every deploy, run the smoke script against the live site. It prints one `PASS`, `FAIL` or `SKIP` line per check and exits non-zero if any check fails.

It checks that:

- `ai-agent/index.json` returns 200 with `Cache-Control: no-cache`.
- The content-hashed `manifest.<hash>.json` and `chunks.<hash>.json` files named in it return 200.
- `<baseUrl>_env/ai-agent.env.json` returns 200 with `no-cache` and validates (`validate-env`; when Node.js is not installed it only checks that the file parses and `schema` is `ai-agent.env/v1`, and says that full validation was skipped).
- If `ai.enabled` is true and an endpoint is set, the CORS preflight to `<endpoint>/chat/completions` succeeds with a matching `Access-Control-Allow-Origin`, and `GET <endpoint>/models` returns 200.

`URL` is the site base URL including the subpath, for example `https://host/kb/`.

**Apache or nginx (sh, needs curl; Node.js optional):**

```sh
scripts/smoke.sh https://host/kb/
scripts/smoke.sh --env-path /_env/ai-agent.env.json https://host/kb/   # non-default env file location
```

**IIS (PowerShell 7 `pwsh`, or Windows PowerShell 5.1):**

```powershell
pwsh scripts/smoke.ps1 https://host/kb/
pwsh scripts/smoke.ps1 -EnvPath /_env/ai-agent.env.json https://host/kb/
```

**Air-gapped sites:** pass `--air-gapped` (sh) or `-AirGapped` (PowerShell) to skip the proxy checks. They are also skipped when the environment file has `ai.enabled: false`.

If your proxy needs a key to list models, set `AI_AGENT_SMOKE_KEY` in the environment; it is sent as a Bearer token to `/models` and never printed.

CI runs both scripts (with and without the air-gapped flag) against `scripts/serve-build.mjs` and the mock LLM. The unit test `packages/docusaurus-plugin-ai-agent/test/smoke.test.ts` runs `smoke.sh` against a fixture site on a free port.

## Deploying index updates

The docs index lives in `ai-agent/` under the site's base URL (`<baseUrl>ai-agent/`; in the build output that is `build/ai-agent/`). It has one fixed-name pointer, `index.json` (served `no-cache`), and content-hashed files, `manifest.<hash>.json` and `chunks.<hash>.json`, that never change once written.

Open tabs re-check `index.json` when they regain focus (at most once a minute) and every 10 minutes while visible. When the version changed, a tab fetches the new files in the background, uses them for search straight away, and shows "Docs updated. Reload". A tab that opened before the deploy and has not loaded the index yet reads the new pointer, so it is never affected.

`docusaurus build` empties `build/`, so the build cannot keep old hashed files for you. A tab that read the old pointer just before your deploy may still ask for the old hashed files. If they are gone, the tab re-reads the pointer once and carries on with the new files. Keeping the old files for a while avoids even that:

1. Copy `ai-agent/manifest.*` and `ai-agent/chunks.*` to the server first.
2. Copy everything else next (pages and assets).
3. Copy `ai-agent/index.json` last, so it never points at files that are not there yet.
4. Do not delete the old hashed files as part of the deploy (do not mirror with a delete option for `ai-agent/`; for example, no `robocopy /MIR` or `rsync --delete` on that folder).
5. Prune now and then, keeping the newest 3 sets (the current set counts).

**Prune on IIS (PowerShell), run in the `ai-agent` folder:**

```powershell
foreach ($p in 'manifest','chunks') { Get-ChildItem "$p.*.json" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item }
```

**Prune on Apache or nginx (sh), run in the `ai-agent` folder:**

```sh
for p in manifest chunks; do ls -t "$p".*.json | tail -n +4 | xargs -r rm --; done
```

Each deploy writes one new `manifest` and one new `chunks` file, so keeping 3 of each keeps 3 sets. Run the [smoke check](#smoke-check) afterwards.

In `npm start` and other dev rebuilds the plugin does this itself: it keeps the newest 3 sets.

## Common questions

### A user says their key is locked

The banner says "Your API key is locked." and, if `ai.apiKeyUnlockUrl` is set in the environment file, shows an "open unlock page" link. The plugin treats a response as "locked" when its status is in `keyLockedMatcher.statuses` (default 401, 403 and 423) and the error text matches `keyLockedMatcher.messagePattern` (default `lock`, case-insensitive). The key is kept, never deleted.

1. The user unlocks the key in the proxy's own page, then chooses **Retry**. The same key is used.
2. If the banner does not appear for a locked key, the proxy answers with a status or text that does not match. Ask the proxy team what a locked key returns (Appendix A, question 2), and set `keyLockedMatcher` in the site's build options to match. This is a build option, so it needs a new build.
3. The plugin re-checks the key (a `GET` of `ai.apiKeyCheckPath`, default `/models`) when a page loads, when a key is saved, and when the window regains focus (at most every 5 minutes). It never prints or stores the key in diagnostics.

### The agent says "Rate limited" (429)

The banner counts down "Rate limited — retrying in Ns" with a Cancel button. The plugin waits for the `Retry-After` value (at most 60 seconds), and retries **once**. A second 429 shows the "Rate limited" banner.

The browser can read `Retry-After` only if the proxy sends `Access-Control-Expose-Headers: Retry-After`. Without it, the plugin waits a random 2 to 5 seconds instead. If users see short waits and still hit the limit, ask the proxy team to add the header and to say what the limit per key and per model is (Appendix A, questions 1 and 4).

The plugin also gives up when the proxy is slow: 60 seconds with no first token, or 30 seconds between chunks. After 20 seconds the user sees the elapsed time and a Cancel button. On any failure, the banner lists the top keyword matches from the docs index, so the runbook is still one click away.

### The agent says the docs search index did not load

The message names the docs search index and the file. It never blames the LLM. It means the browser could not read `ai-agent/index.json` or one of the hashed `manifest.*` or `chunks.*` files.

1. Ask the user to reload the page. A deploy may have been in progress.
2. Run the [smoke check](#smoke-check). It tests `index.json` (200 and `no-cache`) and the hashed files named in it.
3. Check that the deploy order was followed, and that the hashed files were not deleted. See [Deploying index updates](#deploying-index-updates).
4. A server that answers a missing file with an HTML page (a catch-all) is treated as "missing". Check that `ai-agent/` is served as static files.

### Users see "Docs updated. Reload"

A newer docs index was deployed. The tab has already loaded the new index in the background, and search uses it at once. **Reload** shows the new pages. It is not an error. A user can dismiss it, and it will come back for the next version. If it appears when you did not deploy, check that two servers behind a load balancer hold the same build.

### AI is off and users do not know why

Open `/about`. It shows the environment, whether AI is on, the reason, and any problems in the environment file (by field). The usual reasons are: the file is missing (check the `_env` mapping), it is not valid JSON or fails the schema (run `validate-env`), `ai.enabled` is `false`, or the plugin is older than `minPluginVersion`.

### A change to the environment file has no effect

The file is read on each page load. Check that it is served with `no-cache` (smoke check), that no proxy or CDN in front caches it, and that the user reloaded the page. Also check that you edited the file the web server serves, not a copy.

### A user lost an incident or run

Records live in the user's browser only. If the browser data was cleared, or the user changed browser, profile, origin or `baseUrl`, the records are not there. Ask whether they downloaded a copy. Incident JSON and the work-log JSON can be imported on `/incident` and `/worklog`. While a SEV1 or SEV2 incident is open, the plugin asks for a download every 30 minutes by default (`incident.exportReminderMinutes`). Records that could not be read are moved aside under a `quarantine` key, not deleted. They are in the **Download a backup** file on `/about`.

### Diagnostics for a support ticket

On `/about`, the **Diagnostics** section shows the plugin version, Git SHA, build time, index version and the last error. **Copy diagnostics** copies a text block with the same facts, plus the environment, AI status, the endpoint **host**, the browser's user agent and the page address without its query or hash. The API key is never included, and secrets are masked. Ask users to paste that block into the ticket.

### Reset a user's browser data

On `/about`, **Data in this browser** has **Download a backup** (the key is not in it) and **Clear all AI data…**. Clearing removes only this site's data. It warns when an incident is open.

## Escalation

1. **Search or docs pages are down, or the index will not load:** the hosting team. Give them the smoke-check output.
2. **AI answers fail for everyone (errors, timeouts, 5xx, CORS):** the LLM proxy team. Switch AI off with the [kill switch](#kill-switch) first if users are blocked. Give the proxy team the diagnostics block and the time of the failures.
3. **Locked keys, rate limits, new keys:** the LLM proxy team.
4. **A suspected exposed key or leaked data:** the proxy team (to lock the key) and the security contact. See the [threat model](security/threat-model.md).
5. **A bug in the plugin:** open an issue in the repository, with the diagnostics block. For a vulnerability, report it privately (see `SECURITY.md`).

Fill in the contacts in [Who runs this](#who-runs-this).

## Information the proxy team needs

Send these questions to the LLM proxy team before you turn AI on in an environment, and file the answers with the environment's records.

1. Is CORS allowed for our exact dev, test and prod origins? Specifically:
   - `Access-Control-Allow-Origin` set to the origin, not `*`;
   - `Access-Control-Allow-Methods: GET, POST, OPTIONS`;
   - `Access-Control-Allow-Headers: Authorization, Content-Type, Accept`;
   - `Access-Control-Max-Age` of at least 600;
   - `Access-Control-Expose-Headers: Retry-After`. Without it the browser cannot read `Retry-After`, so the client falls back to a 2 to 5 second wait;
   - preflight requests that need no auth.
2. Is auth `Authorization: Bearer <user key>`? What are the key lifetime, rotation and idle lock? What status code and body does a locked key return (it must match `keyLockedMatcher`)? Is the key ever echoed in an error body?
3. Is SSE passed through unbuffered (`X-Accel-Buffering: no`, no gzip on `text/event-stream`)? Does SSL inspection buffer it on the client path?
4. What are the rate limits per key and per model? Is `Retry-After` sent on a 429? What are the idle and upstream timeouts?
5. Which models support `tools`? Is `/models` scoped to the key? Is there a lightweight key-check path (`ai.apiKeyCheckPath`)?
6. What prompt and response data is logged, and for how long? Who can access it? Which data classifications are approved (hostnames, IPs, people's names, incident details)?

What the plugin sends is listed in the [threat model](security/threat-model.md#what-leaves-the-browser). The browser calls `<endpoint>/chat/completions` (POST, streamed), `<endpoint>/models` (GET) and the key check path (GET) with `Authorization: Bearer <key>`.
