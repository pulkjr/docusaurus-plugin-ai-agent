# docusaurus-plugin-ai-agent

A Docusaurus v3 plugin for operations documentation. It adds:

- **A borderless search bar that fills the navbar** (vCenter-style). Instant keyword search (BM25, fuzzy and prefix) runs **without an API key**. Press <kbd>/</kbd> to focus it.
- **A full search page** (`/search?q=`) that shows every result, with section and type filters and pagination. This fixes the "only ~4 results" limit of `@cmfcmf/docusaurus-search-local`.
- **A docs agent**: a robot icon in the navbar opens a dropdown chat. It calls any **OpenAI-compatible** `/chat/completions` endpoint **directly from the browser**, with tool calling over the site's own static index:
  - `search_docs`, `get_doc` and `get_procedure` run locally in the browser.
  - The current page is included as context.
  - **Procedure mode** shows "Step n of m" and walks the user through `type: procedure` docs.
  - The prompt is tuned for outages: answers must cite sources and quote commands from the docs only.
- **A full-page chat** (`/chat`) with a **model picker** that lists the models from `GET /models`.
- **Multiple chats for context switching.** Each chat remembers where you were working, for example "Step 3 of 7 in Upgrade vCenter". Switch from the panel header or the `/chat` sidebar. Coming back shows **You were on step 3… → Go to step 3**. Chats are saved in the browser (see `chatHistory`). Built-in commands: `/new [title]`, `/rename <title>`, `/clear`.
- **Step tracking with a work log.** The checklist button next to the agent icon lights up on procedure pages and fills a ring as you tick steps. Name what you're working on ("Prod Boston VMware cluster"); each tick is logged with the time on `/worklog`, grouped by day, with **Resume at step N** and **Copy as text** for timesheets. Works with AI off (see `worklog`).
- **Incident mode for outages.** Declare an incident with `/incident`, from the offer after `/triage`, or on `/incident`. A pulsing **SEV · clock** appears in the navbar. Everything then lands on one UTC timeline:
  - notes you log by category (Detection, Triage, Mitigation, Escalation, Comms, Resolution), with backdating and pasted command output;
  - escalations to a vendor, the next tier, another team or management (`/escalate vendor VMware support`), each with case number, contact, and the times it was escalated, engaged and released;
  - plus, written automatically: severity and role changes, milestones, runbooks opened, procedure steps ticked, and every question to the agent with its answer.

  Notes are never deleted: edits keep their history, and "Mark wrong" strikes them through. The agent chat linked to the incident sees the timeline, so `/triage` builds on what was already tried, and `/status-update` drafts a stakeholder update. The **Ask the team** tab, between Timeline and After-action report, holds the incident team: an incident coach for escalation and timeline process, a subject-matter expert the model briefs for this incident's technology, and a comms lead, each answering from the incident record and logging to the timeline. The **After-action report** tab computes TTD, TTA, TTC and TTR, has the AI draft the narrative (summary, impact, 5 whys, contributing factors, went well, friction) from the record only, and requires a person to sign it off. It also tracks follow-up actions with owner, due date, priority and ADO work item, and only lets you close the incident once those are in place. **Print / save as PDF** and the Markdown and JSON downloads all produce the same report (see `incident`).

- **Build-time skills.** These are peer-reviewed `ai-skills/*.md` prompts that users run as `/commands`. Skills are validated at build time.
- **100% static.** There is no server component. Each user pastes their own API key into an onboarding modal, and the key stays in `localStorage`. If the proxy reports a **locked key**, the plugin shows a banner with an unlock link and a Retry button that reuses the same key.

```
┌ Ops Docs  Docs  🔍 Search docs or ask the agent…                                  🤖  ◐ ┐
```

## Documentation

| For                  | Read                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting              | [Deployment](docs/deployment.md): base URL, cache headers, CSP, IIS/Apache/nginx, environment and services files                                                                                                                   |
| Platform and support | [Operations](docs/operations.md): deploy, rollback, kill switch, smoke check, FAQs, escalation                                                                                                                                     |
| Security board       | [Threat model](docs/security/threat-model.md): data flow, STRIDE, data classification, retention                                                                                                                                   |
| Your docs site team  | [Consuming the plugin](docs/consuming.md): install, pinning, upgrade, breaking-change policy                                                                                                                                       |
| Writers              | [Authoring kit](docs/authoring/style-guide.md): style guide, [runbook](docs/authoring/runbook-template.md) and [procedure](docs/authoring/procedure-template.md) templates, [review checklist](docs/authoring/review-checklist.md) |

## Repository layout

| Path                                  | What                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `packages/docusaurus-plugin-ai-agent` | The plugin (Node indexer + React theme components)                                    |
| `examples/site`                       | Demo Docusaurus site, used for dev and e2e tests                                      |
| `examples/site/mock-llm`              | Tiny OpenAI-compatible mock server (models, streaming chat + tool calls, locked keys) |
| `e2e/`                                | Playwright tests (search, onboarding, locked key, model picker, skills, axe a11y)     |

## Quick start (this repo)

```bash
npm ci
npm run build:plugin
npm run mock-llm -w example-site &   # mock LLM on :4010
npm start                            # example site on :3000 (dev index from markdown)
# or a production build with the real HTML index:
npm run build && npm run serve
```

In the onboarding modal, use any key. With the mock server, `bad` returns 401 and `locked-*` keys start out locked.
The mock only echoes the top keyword hit (labelled **[Mock LLM]**). To test real answers with a free LLM such as OpenRouter:

```bash
cp examples/site/.env.example examples/site/.env.local   # endpoint + free tool-calling model, no secrets
npm run start:live          # or: npm run build:live && npm run serve
```

Then paste your own OpenRouter key into the onboarding dialog.

## Using it in your site

```bash
npm i docusaurus-plugin-ai-agent
npm rm @cmfcmf/docusaurus-search-local   # replaced by this plugin
```

```ts
// docusaurus.config.ts
plugins: [
  [
    'docusaurus-plugin-ai-agent',
    {
      // The LLM endpoint is not set here. In production it comes from _env/ai-agent.env.json on each server.
      apiKeyHelpUrl: '/docs/ai-agent/api-key', // your "how to get / unlock a key" page
      // apiKeyCheckPath: '/key', // authenticated GET used to verify keys (default /models)
      // chatHistory: { storage: 'local', maxChats: 20, retentionDays: 14 }, // 'session' = tab only
    },
  ],
],
themeConfig: {
  navbar: {
    items: [
      { type: 'docSidebar', sidebarId: 'docs', label: 'Docs', position: 'left' },
      { type: 'search', position: 'left' },        // fills the free space
      { type: 'custom-aiAgent', position: 'right' }, // agent icon + dropdown
    ],
  },
},
```

The `endpoint`, `chatModel`, `modelAllowlist` and `apiKeyUnlockUrl` options are for the dev server (`docusaurus start`) only. A production build ignores them and warns, because plugin options are visible in the bundle. Each server provides the endpoint in `<baseUrl>_env/ai-agent.env.json`, outside the deployed folder, so one build works in every environment. If that file is missing or invalid, has no endpoint, or sets `ai.enabled: false`, the plugin runs in **search-only mode** (AI off; search, work log and incidents still work). See [Deployment](docs/deployment.md#the-environment-file).

Requirements for the LLM gateway:

- **CORS** must allow your docs origin, with the `Authorization` and `Content-Type` headers.
- It must accept `Authorization: Bearer <key>`.
- It must serve `/models` and `/chat/completions` with `tools` and SSE `stream: true`. If the server ignores streaming and returns plain JSON, the client handles that too.

See [`packages/docusaurus-plugin-ai-agent/README.md`](packages/docusaurus-plugin-ai-agent/README.md) for every option.

### Styling

The UI uses a small set of CSS variables built on the site's Infima theme, so it follows your colours, fonts and dark mode: five text sizes, a 4px spacing scale, four control heights, and control, surface and pill radii. Override any of them in your `custom.css`:

```css
:root {
  --ai-agent-font-md: 1rem; /* message text */
  --ai-agent-control-height: 2.25rem; /* buttons, selects */
}
```

All buttons go through one `Button` component (`default`, `primary`, `ghost`, `danger`, `link`). See `src/client/styles.css` for the full token list.

**Contrast.** Coloured text uses text-role tokens rather than Infima's base shades, which fall below 4.5:1 on some surfaces:

- `--ai-agent-accent-text` and `--ai-agent-danger-text` / `-warning-text` / `-success-text` switch to light shades in dark mode.
- Filled badges use `--ai-agent-danger-strong` behind white text.
- Text on an accent fill follows Infima's `.button--primary`.

So the plugin's own UI passes WCAG 2.2 AA with any palette that gives `--ifm-color-primary` at least 4.5:1 on white. Your site's own chrome (sidebar, links) still needs a `[data-theme='dark']` primary palette that reads on the dark background; [`examples/site/src/css/custom.css`](examples/site/src/css/custom.css) shows one.

## How retrieval works (no server)

1. **Build time (`postBuild`).**
   - The plugin parses every built HTML page into sections split at h1–h3. It keeps heading anchors and keeps code blocks line by line.
   - It chunks the text and writes `build/ai-agent/manifest.<hash>.json`, `chunks.<hash>.json`, and a fixed `index.json` pointer.
   - Procedures (front matter `type: procedure`) get their ordered steps from `include::[title](./path.md)` lines. A copy of an included file inside the procedure's folder takes priority over the original file.
2. **In the browser.**
   - A Web Worker builds a MiniSearch index on first focus. Keyword search needs no key.
   - Identical procedure-step copies are collapsed into one result.
3. **The agent.**
   - The model receives the system prompt, the current page context, the procedure context, and optionally skill instructions.
   - It calls tools, which the browser executes against the same index.
   - It answers with citations. The tool loop is capped by `maxToolRounds`.
4. **Phase 2 (not implemented yet).** Optional build-time embeddings as static int8 vectors, merged with BM25 via RRF behind the same `search_docs` tool. The `embeddings` options are reserved.

## Quality gates and DevSecOps

| Workflow         | Gate                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | Prettier check, ESLint, typecheck, skills validation, unit tests (Node 26) with coverage, site build, Playwright e2e, then axe (WCAG 2.2 AA, any impact, light + dark) as its own step, and the packed-tarball consumer test (fresh Docusaurus 3.5.2 and 3.latest sites). Unit tests keep the CSS on the design tokens and browser code safe for Babel loose mode. `CI OK` is the single required check. |
| `pr-lint.yml`    | Conventional PR title (drives release-please), Prettier on changed files                                                                                                                                                                                                                                                                                                                                 |
| `security.yml`   | gitleaks (full history + tree, checksum-verified binary), dependency review (high+ CVEs, copyleft licences), `npm audit --audit-level=high`, `npm audit signatures`, OSV-Scanner (SARIF), actionlint + zizmor                                                                                                                                                                                            |
| `codeql.yml`     | CodeQL `security-extended` for JavaScript/TypeScript                                                                                                                                                                                                                                                                                                                                                     |
| `scorecard.yml`  | OpenSSF Scorecard                                                                                                                                                                                                                                                                                                                                                                                        |
| `release.yml`    | release-please; once `CI OK` passed on the release commit, the `.tgz`, `SHA256SUMS`, CycloneDX SBOM and a build attestation go on the GitHub release. npm publish (provenance, trusted publishing) is a separate manual run                                                                                                                                                                              |
| `dependabot.yml` | Weekly grouped npm and Actions updates with a 7-day cooldown                                                                                                                                                                                                                                                                                                                                             |

All actions are pinned to commit SHAs and every job runs `step-security/harden-runner`. Root `overrides` patch the vulnerable transitive dependencies of Docusaurus 3.10 (`tinypool`, `websocket-driver`, `serialize-javascript`, `uuid`). Locally, Husky runs Prettier on staged files, plus `gitleaks` if it is installed.

To finish setup on GitHub (branch rulesets, secret scanning, push protection, the npm trusted publisher), see [`docs/repo-setup.md`](docs/repo-setup.md).

## Scripts

| Command                                    | Does                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `npm run format` / `format:check`          | Prettier write / check                                                                            |
| `npm run lint`                             | ESLint                                                                                            |
| `npm run typecheck`                        | `tsc --noEmit` for the plugin and the example site                                                |
| `npm test` / `test:coverage`               | Vitest unit tests                                                                                 |
| `npm run build`                            | Build the plugin and the example site                                                             |
| `npm run test:e2e`                         | Playwright e2e (needs `npm run build` first; serves the build on :3210, override with `E2E_PORT`) |
| `npm run test:consumer -- --docusaurus ^3` | Pack the plugin, install it into a fresh Docusaurus site, build and run the `@smoke` e2e          |
| `npm run test:a11y`                        | axe checks of the plugin UI, light and dark                                                       |
| `npm run validate:skills`                  | `docusaurus ai-agent:validate` on the example site                                                |
