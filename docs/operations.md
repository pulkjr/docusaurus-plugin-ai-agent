# Operations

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
