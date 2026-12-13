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
