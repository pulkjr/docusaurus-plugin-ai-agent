# Release readiness plan: docusaurus-plugin-ai-agent

_2026-12-13. From a read-only review by seven personas: SDLC/release, process owner + technical writer, ITIL incident coordinator, security & compliance, on-call admin, platform/hosting, and problem/change/knowledge manager._

## Verdict

**The tool is not ready for production yet. The code itself is in good shape.**

- Lint and typecheck are clean, and all 192 unit tests pass.
- There is no XSS path. The agent's tools are read-only and local.
- Supply-chain CI is strong.
- The incident model (UTC, never-delete, revisions, close gates) is of audit quality.

**What blocks release:**

1. The release pipeline has never run, and its first publish would fail.
2. Secrets and the API key lack safeguards.
3. Records exist in only one browser and can be lost.
4. Operations has no levers: no kill switch, no version stamp, no timeouts.
5. A few outage-UX traps would make on-call staff give up on the tool.

**Position (decided, D2):** the tool is a **scribe** that helps make the artifacts. The ITSM tool (ServiceNow/ADO) stays the system of record for incidents, changes and problems. That scope keeps 0.1.0 achievable. The org-level items, such as a shared store and SSO identity, go to Phase 3.

**One artifact, every environment (decided, D6):** the same build is deployed everywhere, including air-gapped sites. Everything that varies by environment (LLM endpoint, unlock URL, ITSM link templates, CI list, AI on/off) lives in an **environment file on the IIS/Apache server, outside source control**, with a documented JSON shape. See [Appendix C](#appendix-c-environment-file-ai-agentenvv1). This replaces "endpoint fixed at build".

---

## Decisions needed (owner: you, unless noted)

| #     | Decision                                                                                                                                 | Recommendation                                                                                                                                                                                                                                                                                  | Blocks        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| D1    | Repo visibility and registry                                                                                                             | **Decided in part.** The repo is public and the remote is set. Whether to publish to public npm is **still open**. Until then, each release attaches a `.tgz` and its SHA-256 to the GitHub release. That works for air-gapped sites and internal mirrors. npm publish is a manual, opt-in job. | Phase 0       |
| D2    | System of record                                                                                                                         | **Decided.** ITSM is the record. This tool is the scribe that helps make the artifacts.                                                                                                                                                                                                         | —             |
| ✅ D3 | API key storage                                                                                                                          | **Decided.** Keep `localStorage` with no expiry. No per-tab option. Add a **Clear all AI data** button.                                                                                                                                                                                         | A2            |
| D4    | Navbar search Enter default                                                                                                              | **Decided.** Leave Enter as it is (it asks the agent). The fallback still applies: a failed or slow agent call shows the top keyword hits (C1).                                                                                                                                                 | C1            |
| D5    | Doc ownership and review front matter                                                                                                    | **Decided.** Add one site-wide documentation owner (`docsOwner`). Each doc may set `owner`, `lastReviewed` and `reviewCadence`, all optional. A doc without its own `owner` falls back to `docsOwner`. Nothing is required, so the build never fails on these fields.                           | E3, E4, P2.9  |
| D6    | Where environment specifics live                                                                                                         | **Decided.** In a server-side JSON file outside source control, in a documented shape. The artifact is the same in every environment, and some environments are air-gapped. The CI list can live in the same file (Appendix C).                                                                 | B1, B2, F3    |
| D7    | Change ticket at the start of a run                                                                                                      | **Decided: b, prompt that can be skipped.** Docs with `change: normal` ask for a change ticket when the run starts. "No ticket" is allowed and logged with a reason. Docs with `change: standard` show a badge and do not prompt.                                                               | P2.3          |
| X1    | **Proxy team**: answer the questions in [Appendix A](#appendix-a-questions-for-the-proxy-team)                                           | —                                                                                                                                                                                                                                                                                               | P1-B, go-live |
| X2    | **Hosting team**: agree to the requirements in [Appendix B](#appendix-b-requirements-for-the-hosting-team)                               | —                                                                                                                                                                                                                                                                                               | go-live       |
| X3    | **You**: run a build against a copy of the real docs repo to confirm the `include::` syntax and copy layout                              | —                                                                                                                                                                                                                                                                                               | go-live       |
| X4    | **Security board**: sign off on the threat model, data-flow diagram (DFD) and data classification. Approve the proxy for this data class | —                                                                                                                                                                                                                                                                                               | go-live       |

---

### D7 explained: change ticket at the start of a run

Many procedures, such as patching an ESXi host or upgrading vCenter, are **changes** under ITIL. Your change process probably requires an approved change ticket (CHG) before work starts. The question is how hard the tool should push for that ticket when someone starts working through such a procedure:

| Option                                   | What the user sees when they tick step 1 or name the run                                                                                                                                                                                                      | Good for                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **a. Optional field**                    | The run has a "Change #" field they can fill in any time. Nothing prompts.                                                                                                                                                                                    | Minimal friction                                             |
| **b. Prompt, skippable** _(recommended)_ | Only for docs with `change: normal` front matter, a prompt appears: "Change ticket for this work?" They can enter it or choose "No ticket" (logged with the reason). Docs with `change: standard` show a "Standard change, pre-approved" badge and no prompt. | Change evidence without blocking anyone mid-outage           |
| **c. Required**                          | Steps cannot be ticked on a `change: normal` doc until a CHG number is entered.                                                                                                                                                                               | Strict change control, but it gets in the way in emergencies |

Whatever the choice, the number lands in the run, the work log, the ADO export and the change-evidence export (P2.1, P2.2). With option b or c, a link to the ticket comes from `links.itsmChange` in the environment file.

## Phase 0: Release plumbing (before any feature work). About 2–3 days

| ID     | Work                                                                                                                                                                                                                                                                                  | Acceptance criteria                                                                                                   | Effort |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| ✅ 0.1 | Replace the `OWNER` placeholders in `packages/*/package.json:35` and `.github/CODEOWNERS`. Add `ai-skills/`, `skills/`, `src/client/llm/` and `docs/**` to CODEOWNERS.                                                                                                                | `grep -r OWNER package.json .github docs packages/*/package.json` returns nothing.                                    | S      |
| ✅ 0.2 | Apply D1. The release workflow attaches the packed `.tgz` and `SHA256SUMS` (plus the SBOM) to every GitHub release. npm publish becomes a manual `workflow_dispatch` job that is off until you decide, and it is provenance-ready (npm ≥ 11.5). Update `docs/repo-setup.md` to match. | A release produces a `.tgz` and checksum on the GitHub release. No npm publish happens unless the job is run by hand. | S      |
| ✅ 0.3 | Bootstrap release-please: set the manifest to `0.0.0` (or `release-as: 0.1.0`) and add `bump-minor-pre-major`.                                                                                                                                                                        | The first release PR proposes **0.1.0**.                                                                              | S      |
| ✅ 0.4 | Add `LICENSE` to the package `files` list.                                                                                                                                                                                                                                            | `npm pack` contains LICENSE.                                                                                          | S      |
| ✅ 0.5 | Gate the publish job on "CI OK" for the release SHA.                                                                                                                                                                                                                                  | A release commit with failing e2e is not published.                                                                   | S      |
| ✅ 0.6 | Add a packed-tarball consumer test. `npm pack`, then install into fresh Docusaurus **3.5** and **3.latest** sites (not as workspaces), build both, and run the smoke e2e against them.                                                                                                | A CI job exists and is green.                                                                                         | M      |
| ✅ 0.7 | Make peers and engines match what is tested. Declare `theme-classic` as a peer, drop the unused `theme-common`, and set `engines >=26`.                                                                                                                                               | The ranges equal the CI matrix.                                                                                       | S      |
| ✅ 0.8 | Give Playwright a dedicated port, so it never reuses a dev server on :3000.                                                                                                                                                                                                           | `test:e2e` passes while a dev server runs on :3000.                                                                   | S      |
| ✅ 0.9 | Make the first commit, push it, and open a no-op PR.                                                                                                                                                                                                                                  | CI OK, Security OK, PR title and Analyze are all green. Release-please opens its PR.                                  | M      |

**Phase 0 status (2026-12-13): done.** Notes and deviations:

- **0.1** The acceptance grep is word-based (`grep -rw OWNER`), because file names like `CODEOWNERS` contain the string.
- **0.2/0.5** `release.yml` has three jobs. `release-please`. `artifacts` waits up to 50 minutes for **CI OK** on the release SHA, then attaches the `.tgz`, `SHA256SUMS` and `sbom.cdx.json`, plus a build attestation. `publish-npm` is `workflow_dispatch` only: it is run from the release tag, verifies the checksum and attestation, and publishes the attached `.tgz` unchanged. An optional `RELEASE_PLEASE_TOKEN` gives the release PR CI checks. See `docs/repo-setup.md`.
- **0.3** The manifest and package are at `0.0.0` with `release-as: 0.1.0`. **Remove `release-as` right after v0.1.0 is cut.**
- **0.6** `scripts/consumer-test.mjs` (`npm run test:consumer`) is the CI job `consumer`. The fixture deliberately has no browserslist.
  - It found real bugs that the workspace example could not show:
    1. Docusaurus compiles plugin browser code with Babel `loose: true`. With the default browserslist, `[...map.values()]` became `[].concat(iterator)`, which crashed `/worklog` and broke search term merging, the ADO export and the incident report. All nine spreads now use `Array.from`. `test/looseSpread.test.ts` is a type-aware guard against regressions.
    2. When the plugin is installed from `node_modules`, the search worker chunk gets Docusaurus's `__webpack_require__.gca` runtime injected and fails to load. Search now falls back to the main thread (`ResilientSearchClient`). The root-cause fix is tracked in P2.8.
  - **Fresh installs of Docusaurus 3.5–3.9 no longer build with today's webpack 5.113.** This is upstream, and our plugin is not involved: 3.5 deep-imports a removed webpack file, and 3.6–3.9 fail the ProgressPlugin schema. Existing sites keep their locked webpack. CI therefore tests 3.5.2 with `webpack@5.94.0` pinned (its era) and `^3` unpinned. Mention this in F4 (consuming.md).
- **0.7** `@docusaurus/theme-classic` is a peer marked **optional** in `peerDependenciesMeta`. A required peer made npm install theme-classic 3.10 beside `preset-classic@3.5.2`'s own copy, and that broke the build. `@docusaurus/utils-validation` was relaxed to `^3.5.0` so it dedupes with core. `engines.node` is `>=26` (CI runs 26; raised from 22 on 2026-12-13 at the owner's request).
- **0.8** Playwright serves the build on **:3210** (`E2E_PORT`), with `reuseExistingServer: false`. `E2E_BASE_URL` targets an external site and is used by the consumer test.
- **0.9** As authorized, the commits were pushed straight to `main` with no PR. The first CI run on `main` is the check.

---

## Phase 1: Release blockers for v0.1.0. About 3–4 weeks

The work is split into workstreams that can run in parallel. The data-safety work in A must land before D, because D builds on the import and versioning in A.

### A. Data safety and security

| ID    | Work                                                                                                                                                                                                                                                                                                                                                                                                                  | Acceptance criteria                                                                                                                                    | Effort |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ✅ A1 | **Redact secrets at every point where text leaves the browser.** One `maskSecrets()` runs before the LLM call, the report and print, the ADO export, email drafts and chat send. Widen the patterns to cover JWT, `sk-`, `ghp_`, Azure SAS `sig=`, connection strings, `Authorization:`, `-p<pass>` and PEM. The incident output field (`Detail.tsx:117`) and the chat composer warn the same way the annotator does. | A test corpus finds no secret in any outbound payload or file.                                                                                         | M      |
| ✅ A2 | **Key controls (D3).** Add **Clear all AI data**: it wipes every `ai-agent:*` key, offers an export first, and asks to confirm. Re-validate the key on load and on focus. The endpoint must be `https`, except localhost. The key stays in `localStorage` with no expiry.                                                                                                                                             | After clearing, no `ai-agent:*` keys remain. An `http://` endpoint in the environment file is rejected and shown in diagnostics.                       | S      |
| ✅ A3 | **Storage schema.** Namespace keys by `baseUrl`. Give every record a `v` (missing means v0). **Quarantine unparseable records instead of deleting them** (`worklog.ts:283`, `chats.ts:200`). Never purge a closed incident or a change-tagged run that changed after its last export.                                                                                                                                 | v0 and future-version fixtures for incident, run and chat load with no key deleted and unknown fields kept. Two sites on one origin do not share data. | M      |
| ✅ A4 | **Durability.** Call `navigator.storage.persist()` on the first incident or run. While a SEV1/2 incident is open, prompt for an export every N minutes. Warn before "clear" when an incident is open.                                                                                                                                                                                                                 | Unit-tested, plus an e2e test for the prompt.                                                                                                          | S      |
| A5    | **Import and merge.** Import `ai-agent.incident/v1` and work-log JSON on another browser, merging by entry ID.                                                                                                                                                                                                                                                                                                        | Re-import is a no-op. Conflicts on single-value fields are logged as timeline entries. The timeline is identical after a round trip.                   | M      |
| ✅ A6 | **URL hygiene.** User and model `href`s allow `http(s)` only (CloseOut review link, Markdown). The iframe `src` must be a same-site path. External links in agent answers show the destination host.                                                                                                                                                                                                                  | Unit tests for `javascript:`, `data:` and `//evil` URLs.                                                                                               | S      |
| ✅ A7 | **A CSP that is tested.** Replace the `SECURITY.md:11` example with a policy that works: `frame-ancestors 'self'`, a hash for the color-mode script, `worker-src 'self'`, and `connect-src 'self' <proxy>`.                                                                                                                                                                                                           | e2e runs with that CSP enforced, and no violations appear in the console.                                                                              | S      |
| ✅ A8 | Un-strike keeps the strike history (`incident.ts:714`).                                                                                                                                                                                                                                                                                                                                                               | Strike, un-strike and strike again all appear in the revisions.                                                                                        | S      |

**A1 status (2026-12-13): done.**

- `src/client/redact.ts` owns `findSecrets`, `maskSecrets` and `maskDeep` (which masks JSON values, never serialized JSON, so files stay valid). `annotations.ts` re-exports the first two. It now covers PEM, JWT, `sk-`/`sk-proj-`/`sk-ant-`, `ghp_`/`github_pat_`, AWS, SAS `sig=`, URL credentials, `Authorization:` headers, connection-string `Password=`/`AccountKey=`/`SharedAccessKey=` (inside `;` strings), `mysql`/`mysqldump -p<pass>`, Bearer, and the generic `password`/`token`/`api_key` rules. Masking is idempotent.
- Chokepoints:
  - `streamChat` masks every message, and tool-call arguments as JSON (`maskMessages`).
  - `client/outbound.ts` provides `downloadText`, `downloadJson` and `copyText`. Every download and copy goes through them, except copying a code block from an agent answer.
  - `mailtoHref` masks the subject and body.
  - `reportMarkdown()` returns masked text. That covers print, the Markdown download and copy, because print renders the same Markdown.
- Records in the browser keep what was typed. `SecretWarning` (with "Mask it") appears in the incident note/output composer and the agent composer; the annotator kept its own warning.
- **Behaviour change:** after a plain space, the generic rule now needs a secret-looking value (6+ characters with a digit or symbol). "Reset the password in the UI" and "Token expired" are no longer masked; `password=x` and `token: x` still are.
- A masked export re-imported into the browser that made it is a no-op: `restoreMasked()` puts the local text back where the imported value is exactly its masked form, and is called in `mergeIncident`/`mergeRun`.
- Tests: `test/redact.test.ts` covers a 22-secret corpus, benign ops text, and every outbound path, plus round trips. `e2e/redact.spec.ts` covers the warning and Mask it, the JSON and Markdown downloads, and the LLM request body. The a11y suite covers both warnings.

**A2 status (2026-12-13): done.**

- `siteStorage.ts` gains `siteOwnedKeys`, `clearSiteData`, `siteBackup` (`ai-agent.backup/v1`) and `rawStorage`. "This site" means the `ai-agent@<baseUrl>:` prefix, plus un-prefixed keys only while `legacyClaimedBy` names this site. The claim key itself is kept. Local and session storage are both cleared.
- The UI is a "Data in this browser" section on `/about` (`AiAgentAboutPage/SiteData.tsx`): a stored-item count, **Download a backup** (masked by A1, never the API key) and **Clear all AI data…** with an inline confirm. The confirm offers the backup first and warns when an incident is open, which also covers that part of A4. After clearing, the page reloads with `?cleared=N`, so no in-memory copy writes data back.
- The backup can't be imported yet. It is for archiving. Incidents and work logs still move between browsers with A5's imports.
- The key is re-checked (`checkKey` against `apiKeyCheckPath`) on page load, when a new key is saved, and on window focus (at most every 5 min). A locked or invalid key shows the existing banner on the active chat. With no failed request, **Retry** re-runs the check. The key is never deleted.
- The `http://` endpoint rule came with B2.
- Tests: `test/clearData.test.ts`, `e2e/keyControls.spec.ts` (two sites on one origin, backup, open-incident warning, no keys left; a key locked since the last visit, then Retry), and a11y for the confirm and cleared states.

**A8 status (2026-12-13): done.**

- Timeline entries gain `strikes: {at, actor, action: 'strike'|'restore', reason?}[]`, oldest first, and `struck` stays as the current state. `INCIDENT_VERSION` is now **2**. `strikeHistory()` seeds the history of an entry struck under v1 from its `struck`. The new fixture `test/fixtures/storage/incident.v1.json` (a v1 struck entry) joins the v0/v99 load tests.
- `mergeEntry` unions both sides' histories, and the latest event sets `struck`. That **fixes A5's known limit**: an un-strike now propagates between browsers, and merging is symmetric.
- The timeline shows a "strike history" disclosure once an entry has more than one event. The AAR's "Struck entries" appendix is still D3.
- Tests: `test/incident.test.ts` and `test/importMerge.test.ts` (both merge directions, un-strike propagation); `e2e/strike.spec.ts` (strike, restore, strike again, reload, stored `v: 2`); a11y for the open history.

**A6 status (2026-12-13): done.**

- `src/client/urls.ts` provides:
  - `safeHref`: `http(s)`, `#anchors` and paths only. It rejects every other scheme, including `mailto:`, `data:` and `vbscript:`, plus `javascript:` in any case or with tabs or newlines, any control character, and `//host`, `\\host` and `/\host`.
  - `isHttpUrl`, `sameSitePath` (for iframes) and `hostOf`.
- Agent Markdown links go through `safeHref`. An external link says where it goes (`(kb.vendor.example)`) and opens in a new tab. An unsafe link renders as plain text. Images were already off.
- `SafeLink` replaces `Link` wherever the target comes from a stored record: timeline entry links, procedures used, work-log procedure and step links, and the resume bar.
- The Procedures tab frames only `sameSitePath` URLs, and its "Open in a new tab" link gets the same check.
- The "review done elsewhere" URL must be http(s): the input shows an error (`aria-invalid`), `cleanClosure` drops a bad URL, and the close gate requires a real URL or a ticket id.
- Imports: `sanitizeIncidentUrls` (in `parseIncidentExport`) drops unsafe entry and action links, pinned pages off this site, and a non-http review link. Rendering checks again.
- The mock LLM gains a `[links test]` mode for e2e.
- Tests: `test/urls.test.ts` (17 unsafe and 7 safe forms, import sanitizing, close gate); `e2e/urls.spec.ts` (model links, a tampered real export imported in a second browser, the review-link error); a11y for the error and the host label.

**A7 status (2026-12-13): done.** Workstream A is complete.

- `scripts/csp.mjs` builds the policy:
  - it hashes every inline executable script in the build (the colour-mode script and the baseUrl banner; JSON-LD is data and is skipped);
  - `connect-src` gets the origin of the env file's `ai.endpoint`;
  - it also sets `worker-src 'self'`, `frame-src 'self'`, `frame-ancestors 'self'` (the Procedures tab frames this site), `style-src 'self'` plus `style-src-attr 'unsafe-inline'`, `object-src 'none'`, `base-uri`/`form-action 'self'`.
- `scripts/serve-build.mjs --csp` sends it on every HTML response, re-reading the env file per request. Playwright always uses `--csp`, so **all e2e and a11y tests run under the enforced policy**, locally and in CI.
- `e2e/csp.spec.ts` checks the header and walks every surface: search, the search page, the agent with a streamed answer, /chat, the incident report, the Procedures frame, /worklog and /about. It fails on any `securitypolicyviolation` event or CSP console message.
- `SECURITY.md` replaces the old example (`frame-ancestors 'none'` would have broken the Procedures tab, and the colour-mode script was blocked) with this policy, and explains how to recompute it after a Docusaurus upgrade.

**A4 status (2026-12-13): done.**

- `src/client/durability.ts`: `requestPersistentStorage()` asks `navigator.storage.persist()` once per page load, when an incident is declared or a run is started. `/about` shows whether the browser keeps the storage, may clear it, or can't say.
- The export reminder: while a **SEV1/SEV2** incident is open, a fixed card (`ExportReminder`, mounted by `IncidentWatcher`, hidden in print and in the Procedures frame) asks for **Download JSON now** every `incident.exportReminderMinutes` (new option, default **30**, `0` turns it off), counted from the declaration, the last download or the last "Remind me in N minutes". The report's Download JSON counts as a download. The times are kept in `ai-agent:incidentExportedAt:<id>` and `…ReminderSnoozedAt:<id>`, not in the incident record, so the schema is unchanged.
- The warning before clearing with an open incident came with A2.
- Tests: `test/durability.test.ts`; `e2e/durability.spec.ts` (SEV1 with Playwright's clock: due, download, snooze, on another page; SEV3 never reminded); a11y for the card.

**A3 status (2026-12-13): done.**

- `src/client/siteStorage.ts` owns the rules. `siteStorage()` wraps local or session storage so that code keeps using plain `ai-agent:` keys while the stored key is `ai-agent@<baseUrl>:…`. The base URL comes from a client module (`siteInit.ts`, reading `@generated/docusaurus.config`) that runs before render. Un-prefixed keys move once to the first site that loads; the claim is recorded in `ai-agent@:legacyClaimedBy`, and an existing prefixed key is never overwritten.
- Runs, chats and incidents are saved with `v: 1` (`RUN_VERSION`, `CHAT_VERSION`, `INCIDENT_VERSION`). `stamp()` never lowers `v`, so a record from a newer version keeps its `v` and unknown fields when saved here. Fixtures are in `test/fixtures/storage/{run,chat,incident}.v0.json` and `.v99.json`.
- An unreadable record (not JSON, or the wrong shape) moves to `ai-agent:quarantine:<key>@<time>` with its original text. If the copy can't be stored, the original stays. `listQuarantined()` is there for A2's export and diagnostics.
- Deviation: **incidents are never purged**, open or closed. `incident.retentionDays` is still accepted so existing configs validate, but it's deprecated and ignored. Runs with a `workItemId` (and later a D7 `change`) are kept past `worklog.retentionDays` until their last-change day has an ADO export newer than the change.
- The consumer test now serves its site at `/kb/`, and the `@smoke` suite checks that keys land under that prefix.
- For A2: "Clear all AI data" must clear this site's prefix, plus un-prefixed keys if this site holds the legacy claim, not every `ai-agent*` key on the origin.

**A5 status (2026-12-13): done.**

- `src/client/importMerge.ts` holds pure merge functions (`mergeIncident`, `mergeEntry`, `mergeRun`) and parses `ai-agent.incident/v1` and the new `ai-agent.worklog/v1` (every run; the ADO day file can't round-trip). The UI is **Import incident JSON…** on /incident, and **Download work log** and **Import work log…** on /worklog, using the shared `theme/AiAgent/ImportFile.tsx`.
- A conflict entry's id is `import-<hash(incident id, field, imported value)>`, so re-importing is a no-op and two browsers converge. Timeline order is now (`at`, `recordedAt`, `id`) (`byTime`), so merged copies sort the same way.
- Run conflicts keep this browser's value and appear in the import summary only. Runs have no timeline, and adding notes would pollute the ADO export.
- A new incident is imported without its `chatId`, because the chat stays in the original browser.
- Known limits: clearing a field doesn't propagate. (Un-striking does since A8.) Imported `link.url` values are sanitized since A6.
- Tests: `test/importMerge.test.ts` (round trip, re-import no-op, both-sides edits, newer-version fields) and `e2e/import.spec.ts` (two browser contexts). The a11y suite covers the import error and success states.

### B. Operability

| ID    | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Acceptance criteria                                                                                                                                              | Effort |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ✅ B1 | **Environment-neutral build.** Strip the `localhost:4010`, `mock-gpt` and example.com fallbacks from production paths. The production build carries no endpoint. Build-time `endpoint` options remain for dev and the mock only. The build fails if an environment file is found under `static/`, so one is never shipped in the artifact.                                                                                                                                                                      | `grep localhost build/` returns nothing for a prod build. The same `build/` folder works with different environment files.                                       | S      |
| ✅ B2 | **Runtime environment file (D6).** At load, fetch `ai-agent.env.json` (`ai-agent.env/v1`, [Appendix C](#appendix-c-environment-file-ai-agentenvv1)) with `no-cache`. Validate it against the shipped JSON Schema. If it is missing or invalid, AI stays off; search, work log and incident pages work; `/about` says why. `ai.enabled:false` doubles as the kill switch. The plugin ships `schemas/ai-agent.env.v1.json`, an example file, and `npx docusaurus-plugin-ai-agent validate-env <file>` for admins. | e2e runs: no file, an invalid file, AI disabled, and a valid file, all against **one** build. Editing the file on the server takes effect on the next page load. | M      |
| ✅ B3 | **Version and diagnostics.** Add an "About" view (and `/about`) showing plugin version, git SHA, build time, index version, endpoint host and the last error, with a **Copy diagnostics** button.                                                                                                                                                                                                                                                                                                               | The key never appears, and a test asserts that.                                                                                                                  | S      |
| ✅ B4 | **Network resilience.** Abort with no first token after 60s. The gap between stream chunks may not exceed 30s. Show elapsed time and Cancel after 20s. Honour `Retry-After` on 429. Retry once with jitter on 5xx or a network error. Queue a question sent mid-run, or show it as an error; never drop it silently (`agentStore.tsx:486`).                                                                                                                                                                     | The mock LLM gains 429, 503, hung-stream and buffered-SSE modes, each with an e2e test.                                                                          | M      |
| ✅ B5 | **Docs freshness.** The indexer keeps the previous N hashed index files (`indexer.ts:143`). The client re-checks `index.json` on focus and every 10 minutes, and shows "Docs updated, reload".                                                                                                                                                                                                                                                                                                                  | An e2e test rebuilds mid-session and the prompt appears. Old files are still served.                                                                             | S      |
| ✅ B6 | **Smoke script.** `scripts/smoke.sh URL` (plus a PowerShell twin for IIS) checks: `index.json` returns 200 with `no-cache`; the hashed files return 200; the environment file is served with `no-cache` and validates; if AI is on, the CORS preflight succeeds and `/models` works.                                                                                                                                                                                                                            | The scripts are documented and run in CI against the preview server. Air-gapped mode skips the proxy checks.                                                     | S      |
| ✅ B7 | **Clear error messages.** An index load failure no longer reports "LLM endpoint / CORS" (`agentStore.tsx:309`).                                                                                                                                                                                                                                                                                                                                                                                                 | Each failure type has its own message, and unit tests cover them.                                                                                                | S      |

**B1/B2 status (2026-12-13): done.**

- `src/shared/envFile.ts` (`parseEnvFile`) is the one validator. The browser and the `validate-env` CLI (`lib/cli.js`, the package `bin`) both use it. `schemas/ai-agent.env.v1.json` (draft-07) and `schemas/examples/` ship in the package. `test/envFile.test.ts` runs every fixture through both the code and ajv, so they stay in agreement. "`modelAllowlist` must include `chatModel`" is enforced by the code only.
- `src/client/envStore.ts` fetches the file once per page load (`no-cache`, 10s timeout). A server's HTML catch-all page counts as "missing", with a hint. `useAiConfig()` applies the file through the pure `applyEnv()` (`client/envConfig.ts`), so no consumer changed. AI is off while the file loads (and during SSR), and stays off when the file is missing, invalid, unreachable, `ai.enabled:false`, or below `minPluginVersion`.
- The global data never holds an endpoint or model. The `endpoint`/`chatModel`/`embeddingModel`/`modelAllowlist`/`apiKeyUnlockUrl` options are **dev-server only**: `docusaurus start` writes an env file from them into its generated static dir, so `start` and `start:live` work unchanged. A production build ignores them with a warning (plugin options are visible in the bundle). The example config sets them only when `NODE_ENV=development`. `build:live` writes `examples/site/.live-env/` (gitignored) to serve with `scripts/serve-build.mjs`.
- New options: `envFile` (same-server path only) and `aboutRoute` (`/about`, now in the default `excludeRoutes`). The chat route is always registered and shows `AiOffNotice` when AI is off. `/about` shows the environment, AI status, the reason, the file's problems, the endpoint host and the plugin version (B3 extends it). `ai.message` is a site-wide `<aside>` notice (`EnvNotice` in Root).
- The build **fails** when `build/<envFile>` exists. `scripts/check-neutral-build.mjs` runs in CI after the build. It rejects an `_env/` folder, `*env.json`, `localhost:<port>`, `//localhost`, `127.0.0.1:<port>`, `mock-gpt` and the old example proxy host.
- **Deviation:** a literal `grep localhost build/` still finds two hits, and neither is an endpoint: the validator's own "http only for localhost" rule, and a Node `url` polyfill message a dependency bundles. The check targets endpoint-shaped strings instead.
- e2e: `scripts/serve-build.mjs` serves `build/` on :3210 with `_env/` mapped to `e2e/env/`, like the IIS virtual directory or Apache Alias. It is read per request with `no-cache`, and it refuses :3000. `e2e/env.spec.ts` covers a valid file, no file, an invalid file and the kill switch with `ai.message`, plus an on-disk edit that takes effect on reload, all against one build. The a11y suite adds `/about` (on and invalid) and the AI-off chat page with the notice.
- Not done here: stamping `environment.label` into exports needs an export-schema `v` bump, so it goes with D3. The consumer test still has no env file, so it covers "AI off". The `links`/`cmdb` values are parsed and exposed on `useAiConfig()` for D5/E2.

**B3 status (2026-12-13): done.**

- `src/node/buildStamp.ts` stamps `gitSha` (`GITHUB_SHA`, else `git rev-parse --short=12 HEAD`, else "unknown"; it never throws) and `builtAt` into the global data next to `pluginVersion`. Neither value is environment-specific, so the build stays neutral.
- `src/client/diagnostics.ts`: `recordError(source, err)` keeps the last error, masked, in memory and in site-scoped **sessionStorage** (`ai-agent:lastError`, no schema `v`). It is called from `loadDocsData` (index), `agentStore` (send and key re-check) and `envStore`. `loadDocsData` also records the loaded index version. The pure `buildDiagnostics()` outputs the endpoint **host** only and the page URL without its query or hash, and it never reads the key store.
- `/about` gains a Diagnostics section (`Diagnostics.tsx`: a `<dl>`, a Copy diagnostics `Button` through `outbound.copyText`, and an always-rendered `role="status"` region). The endpoint host isn't repeated there because the facts list above already shows it, but it is in the copied text.
- **Architect decision: literal key scrubbing.** Shape-based masking missed opaque proxy tokens echoed back in provider errors, on every outbound path. `redact.ts` `maskSecrets()` (and so `maskDeep`) now first replaces the user's current key, read from `keyStore.getKey()` when masking runs. It replaces the exact form (case-sensitive) and the `encodeURIComponent` form with `****`, and skips keys under 8 characters. Base64 and JSON-escaped forms are deliberately not covered. The `Authorization` header still sends the real key, and a test asserts that. A seeded `sk-proj-…` key now masks whole (`****`) instead of to `sk-proj-****`.
- Tests: `test/diagnostics.test.ts` and `test/knownKey.test.ts` (redact, outbound and chatClient under jsdom); `e2e/diagnostics.spec.ts` seeds an opaque key echoed back in a 500 and asserts it is absent from the clipboard, the page text and the HTML; an a11y case covers `/about` with a last error and the copied state. `.gitleaks.toml` allowlists `test/diagnostics.test.ts` (fake key fixture).

**B4 status (2026-12-13): done.**

- `src/client/llm/resilience.ts` holds the limits (60s first token, which covers the headers and the first chunk; 30s between chunks), `Retry-After` parsing (seconds or an HTTP date, capped at 60s, else a jittered 2–5s), jitter and an abortable sleep. Both timers share one AbortController linked to the user's signal, and they reset per request, so each tool round trip gets its own. On expiry the request fails with the new `timeout` kind ("The LLM stopped responding."). The limits are a `streamChat`/`runAgent` argument for tests only; production uses the defaults.
- **Retry budget: one in total per request**, shared by 429, 5xx and network errors, and only before any body data has arrived. That bounds the worst-case wait. A timeout, a stream error and any other 4xx are never retried. A second 429 surfaces `rateLimited`. The 429 wait shows "Rate limited — retrying in Ns" with Cancel. The ~1s 5xx retry shows nothing.
- `useRunClock()` returns `{running, elapsedMs, slow, wait, secondsLeft}`. After 20s, `RunStatus` shows "Waiting for the LLM… 0:23" (or "Still answering…" once text is streaming) with Cancel. The counter is not a live region; a polite status announces only the transition. **C1 hooks into `slow`.**
- The queue is one-deep, per chat and in memory only (`client/queue.ts`, `QueuedQuestion.tsx`). A question sent mid-run is queued and sent when the run completes. A second one gets an inline alert and keeps the composer text. If the run fails **or is stopped**, the queued question is held with Send now and Remove. `send()` returns `'sent' | 'queued' | 'queueFull'`, and the old silent drops (in `send` and `openIncidentChat`) are gone.
- **Proxy requirement:** the browser reads `Retry-After` only if the proxy sends `Access-Control-Expose-Headers: Retry-After` (added to Appendix A, question 1). The mock sends it.
- The mock has `[429 test]`/`[429 always]`, `[503 test]`/`[503 always]`, `[hang first]` (headers flushed, then nothing), `[hang mid]`, `[buffered sse]` (split mid-line and mid-way through a multi-byte character) and `[retry-after N]`. Mock state is keyed by the full message, so tests add a nonce. `e2e/resilience.spec.ts` (10 tests) uses `page.clock`. There are a11y cases for the slow state, the countdown, the queued chip and the timeout banner. The suite passed on two runs.

**B5 status (2026-12-13): done.**

- **Architect decision, which refines the row:** `docusaurus build` empties `build/`, so the indexer can only keep earlier sets in **dev** (`pruneOldSets` keeps the newest 3 by mtime). In production, keeping old files is a deploy practice: `docs/operations.md` "Deploying index updates" says to copy the hashed `ai-agent/manifest.*`/`chunks.*` files first, the rest next and `index.json` last, never to delete old hashed files, and to prune to the newest 3 with the PowerShell or sh one-liners. A build-side carry-over was rejected because it would make builds non-reproducible. What keeps users safe is the client's tolerance.
- `src/client/freshness.ts` starts watching only after the first successful `loadDocsData`. It checks on focus and visibility (at most once every 60s) and every 10 minutes while the tab is visible and online. When the pointer version differs, it loads the new set in the background, swaps it in place (`subscribeDocsData`, and a search worker/fallback `reload` that keeps answering from the old engine until the new one is ready), and then shows `DocsUpdatedNotice`. The notice sits in `Root.tsx` under `EnvNotice`, with `role="status"`, Reload and Dismiss; a dismissal lasts until the next version. A failed background check keeps the old data and records nothing.
- When `loadDocsData` gets an `index-missing` for a hashed file (a 404 or an HTML catch-all), it re-reads the pointer once. If the version changed, it loads the new set and shows the notice; otherwise it raises the B7 error.
- Tests: `test/retention.test.ts` and `test/freshness.test.ts`. `e2e/freshness.spec.ts` serves its own copy of the build on a free port, rewrites the index mid-session and checks that the notice appears, search finds the marker and the old hashed files still return 200. It also covers a stale pointer. The a11y case covers the notice in light and dark. e2e passed on two runs.

**B6 status (2026-12-13): done.**

- `scripts/smoke.sh [--air-gapped] [--env-path <path>] URL` and `scripts/smoke.ps1` (`-AirGapped`, `-EnvPath`; PowerShell 7 and 5.1) print one PASS/FAIL/SKIP line per check and exit 1 on any FAIL. They check: `ai-agent/index.json` returns 200 with `no-cache`; the hashed manifest and chunks files return 200; the env file returns 200 with `no-cache` and validates through `lib/cli.js validate-env`, falling back to a JSON parse plus a schema check when node is missing. When AI is on, they also run the CORS preflight to `<endpoint>/chat/completions` and `GET <endpoint>/models`. `AI_AGENT_SMOKE_KEY` is sent as a Bearer token and never printed.
- CI (e2e job) runs both scripts, normal and air-gapped, against `serve-build` on :3210 with the mock LLM. The mock returns 401 on `/models` without a key, so CI sets the non-secret `AI_AGENT_SMOKE_KEY=mock-key`. `test/smoke.test.ts` covers a healthy deployment, air-gapped mode, a missing env file and a wrong `--env-path`, against a fixture build on free ports. `docs/operations.md` holds the "Smoke check" section, and F2 grows it.
- `smoke.ps1` was first run in CI: there is no pwsh locally.

**B7 status (2026-12-13): done.**

- `src/client/indexErrors.ts`: `IndexLoadError` has the kinds `index-network` (the fetch rejected), `index-missing` (a non-OK status or an HTML catch-all) and `index-invalid` (bad JSON or the wrong shape). The messages name "the docs search index", the file and the status, and suggest reloading. For hashed files they also mention a possible mid-deploy. They never mention the LLM, the endpoint or CORS. `loadDocsData` records it as `recordError('index', …)` with the error's kind. `agentStore` doesn't record it again, so `/about` keeps the source as `index`.
- `llm/errors.ts`: new kinds `stream` (a mid-stream error, which used to be `server`) and `index`. `API_ERROR_HEADLINE` gives each kind a distinct headline, which `StatusBanner` shows with the detail. The generic "Request failed." is gone. Server text and the network detail go through `maskSecrets`. There is no timeout kind yet; B4 adds it.
- Tests: `test/indexErrors.test.ts` covers every index and LLM kind, the "no LLM/endpoint/CORS" check and distinctness. `e2e/diagnostics.spec.ts` covers an index 404. The a11y case "chat: the docs index failed to load" runs in light and dark.

**Workstream B QA (2026-12-13): done.** An Opus review of `1404acc..b09e16e` found no blockers, 2 major issues, 5 minor ones and 2 nits. All were fixed in `00dfb25` and re-verified, and the re-check's follow-ups went into `c5878c2`.

- Major: provider error text is now masked **before** it is truncated, because a key straddling the 500-character cut leaked a fragment. A queued `/next` now goes through `dispatch`. A queued navigating skill whose chat is no longer active, or whose page has changed, is sent as a normal ask and doesn't navigate.
- Minor: `openIncidentChat` returns `queueFull` (no caller can reach it yet); the stream body is cancelled when a stream ends early; the encoded-key match ignores the case of `%XX`; `client/focus.ts` returns focus to the composer in the same chat view, or to `<main>` (the temporary tabindex is removed on blur); one `QueueAnnouncer` in Root plus an always-mounted status region for the docs notice; `smoke.ps1` survives native stderr on 5.1; `smoke.sh` escapes the key in the curl config and exits on INT/TERM.
- Counts after B: 490 unit, 60 e2e, 44 a11y.

### C. Outage usability (on-call)

| ID    | Work                                                                                                                                                                                                                                                                            | Acceptance criteria                                                                                                       | Effort |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| ✅ C1 | **Search survives an LLM outage (D4: Enter still asks the agent).** When an agent call fails, is locked or stalls past 20s, the banner lists the top keyword hits it already holds (`searchSeed`) as links. When AI is off in the environment file, Enter opens the top result. | With the proxy refused, slow or locked, the top runbook is one click away within 2s. An e2e test covers all three states. | S      |
| ✅ C2 | **Narrow layouts.** The agent, the SEV pill (with milestone state) and the tracker can be reached at 360, 768 and 960px. Today `NavbarItem.tsx:20` returns null in the mobile menu.                                                                                             | e2e and axe pass at all three widths, and the page never scrolls sideways.                                                | M      |
| ✅ C3 | **Onboarding on demand.** The key modal opens only on the first AI use, not on the first visit.                                                                                                                                                                                 | An e2e test confirms that a first visit to a runbook shows no modal.                                                      | S      |
| ✅ C4 | **Day-one help.** Add a `/help` command and a `?` overlay that list every /command, note prefix and hotkey. Ship a "Quick start for on-call" doc with a 60-second tour.                                                                                                         | The overlay is keyboard-reachable and passes axe.                                                                         | S      |
| ✅ C5 | **Annotator clutter.** Put the "Record output / Note / Improve" controls behind one toggle per page. Remembering the state is optional.                                                                                                                                         | At 390px, the first command block is above the fold.                                                                      | S      |

**C1/C3 status (2026-12-13): done.**

- C1: `client/fallbackHits.ts` resolves up to 5 hits when a run starts. It uses `req.searchSeed` when that has hits, and otherwise runs a local `searchChunks(question, 5)`, which needs no LLM. Hits go through `sameSitePath` (on-site paths only), are deduplicated, have 140-character plain snippets, and stay in memory per chat. They are cleared when a run starts, when one succeeds, and on `/clear` or chat delete. `FallbackHits.tsx` renders them inside `StatusBanner` (every failure kind; a user Cancel shows no banner) and inside `RunStatus` while `slow` is true (but not during the 429 countdown). They sit within the single `role="alert"`, before Retry.
- AI off: Enter already opened the top keyword result. With no results, Enter now leaves the dropdown open instead of jumping to the search page.
- C3: **the `onboarding` default changed from `'first-visit'` to `'on-demand'`** (a public option, changed before v0.1.0, and noted in the README). The modal opens only from `execute()` when there is no key, or from the explicit key buttons; the A2 re-check never opens it. Saving the key re-sends the pending question through `retry()`. Closing the modal returns the text to an empty composer.
- With no key, Enter in the search bar opens the top result, because `agentFirst` needs a key. That was already the behaviour; Ctrl+Enter asks the agent and opens the modal.
- Tests: `test/fallbackHits.test.ts`; `e2e/outage.spec.ts` (9 tests: refused, composer without a seed, locked, slow with Cancel, AI off with and without results, and three C3 cases); the a11y cases for the slow state and the error banner with hits run in light and dark. The hits' link colour is `--ai-agent-accent-text` with an underline, for contrast.
- Watch: the a11y case "timeline entry with strike history" (dark) flaked once during implementation, and didn't recur in the gate runs.

**C4/C5 status (2026-12-13): done.**

- C4: `client/helpCatalog.ts` reads its sources directly:
  - commands from `CLIENT_COMMANDS` (now with `help`) plus the site's skills, with `clientCommandAvailable()` shared with Composer;
  - note prefixes from `incident.ts` `CATEGORIES`, hidden when incident mode is off;
  - a `HOTKEYS` list in which each entry names its handler file and a string that file must contain.

  `test/helpCatalog.test.ts` keeps the catalog from drifting. `/help` shows the list inline above the composer and makes no network call. `HelpDialog` (a native `<dialog>` with `showModal()`, a Tab trap, Esc and Close, and focus returned to the opener) opens on `?` outside editable fields and other dialogs, or from the "Keyboard shortcuts and commands" button in the agent panel and on the chat page. The doc is `examples/site/docs/ai-agent/quick-start-on-call.md`.

- C5: one "Show note controls" toggle (`aria-pressed`) in the page bar hides Record output, Note, Improve and the page composer. **It defaults to hidden, even during an incident or run**, because the annotator only mounts then. It is remembered per site in `ai-agent:noteControls`, a plain boolean with no schema. Notes already written always stay visible. The old `ai-agent:showNotes` "hide notes" preference is no longer read. At 390×844 the first `pre` is above the fold.
- Note for docs authors: adding a doc to the example site can shift keyword ranking in the search-dependent e2e tests (`outage`, `agent`).
- Counts: 506 unit, 74 e2e, 50 a11y.

**C2 status (2026-12-13): done.**

- `MobileMenuItems.tsx` renders when `mobile=true`: "Ask the agent", "Incident SEVn · <milestone state>" (danger-coloured when due or overdue; shown only during an incident) and "Work tracker", each a ghost `Button` in a `menu__list-item`. Each one closes the menu with `useNavbarMobileSidebar()` (`@docusaurus/theme-common/internal`, available since 3.0; the consumer test passed on 3.5.2) and opens its panel with `setPanelOpen`, `OPEN_MILESTONES_EVENT` or the new `OPEN_TRACKER_EVENT` (`client/navEvents.ts`). On doc pages Docusaurus shows the docs sidebar first, so the user goes through "Back to main menu" to reach these entries.
- The SEV pill stays in the collapsed bar during an incident (about 120px at 360px). The navbar search container no longer sits pinned over the brand below 997px; it stays in the flow and shrinks. Below 997px the agent, tracker and incident panels are fixed full-width sheets.
- Overflow fixes: the search form wraps; the incident tabs wrap; milestone tables wrap at 576px and below; answer `pre` blocks and tables (`div.tableScroll`, `role="region"`) scroll inside focusable boxes. The mock has a `[long code]` mode.
- `e2e/narrow.spec.ts` (15 tests) runs at 360, 768 and 960px: it reaches the agent, the incident and the tracker, and checks `scrollWidth <= innerWidth` on the main routes, the panels, the dialogs and the banners. The axe suite adds 4 states at **360px only** (the mobile menu, the agent panel with long code and a table, the incident, the tracker), in light and dark.
- Counts: 506 unit, 89 e2e, 58 a11y.

**Workstream C QA (2026-12-13): done.** An Opus review of `e572005..5058888` found no blockers, 1 major issue, 7 minor ones and some nits. They were fixed in `fa9f530` and re-verified, and the follow-ups went into `233e7b2`. C2 is now fully met: axe runs the narrow states at 360, 768 and 960px.

- Major: `@docusaurus/theme-common` is now a **required** peer (`^3.5.0`), because `MobileMenuItems` imports `useNavbarMobileSidebar` from `/internal` and pnpm/PnP wouldn't resolve it otherwise. The hook is called directly; the mobile items only render inside its provider.
- Minor:
  - Fallback hits are guarded by a per-run token (`createRunGuard`) and cleared when the A2 key check fails.
  - The `role="alert"` holds only the headline, with the hits as a sibling region.
  - The note-controls toggle has a fixed label with `aria-pressed`.
  - There is an a11y case for an overdue menu entry.
  - `isAnotherDialogOpen()` stops Esc from closing the tracker or incident panel under the help dialog.
  - Re-sending a question that waited for the key no longer removes the previous failed exchange.
- Left as is: the hidden "Top matches are listed below" sentence is added to the alert when the hits arrive, so a screen reader may announce the alert again (a nit).
- Counts after C: 508 unit, 91 e2e, 80 a11y.

### D. Incident record integrity (scribe-grade)

| ID    | Work                                                                                                                                                                                                                                                                                                      | Acceptance criteria                                                                                            | Effort |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| ✅ D1 | **Honest metrics.** Impact start and detected time stay unset until someone confirms them (`incident.ts:645,654`).                                                                                                                                                                                        | The AAR and trends show "unconfirmed", not 0, and the close gate asks for both times.                          | S      |
| ✅ D2 | **Milestone integrity.** Compliance uses `recordedAt`, not the backdatable `at` (`milestoneRules.ts:291,327`). Backdated entries are flagged. A status update counts only when its sent text is attached.                                                                                                 | Unit tests cover the backdate and "will post soon" cases.                                                      | S      |
| ✅ D3 | **Audit log.** Record every field change (services, impact, work item, SEV, roles), every action removal and every reopen, with old and new values. Reopen keeps the previous closure. The AAR shows the actor for system entries and adds a "Struck entries" appendix. Each entry stores its UTC offset. | Unit tests cover each change type.                                                                             | M      |
| ✅ D4 | **Separate sign-off.** The person signing off must differ from whoever drafted or last edited the AAR. Otherwise they must give a logged override reason.                                                                                                                                                 | Unit and e2e tests.                                                                                            | S      |
| ✅ D5 | **ITSM cross-references.** Add free-text `itsm: {incident, change[], problem}` refs alongside the ADO ID, plus a "related change? yes/no/unknown" field.                                                                                                                                                  | The refs appear in the AAR and JSON. A full-review close requires the ITSM incident ref and the change answer. | S      |
| ✅ D6 | **Handover bundle.** "Hand over" exports JSON plus a summary of open escalations, overdue milestones and current roles. The incoming IC imports it through A5, and the acknowledgement is logged with both names.                                                                                         | e2e round trip across two browser contexts.                                                                    | M      |
| ✅ D7 | Show timeline rows to the second (HH:MM:SS) in the report, with the recorded-at time on backfilled rows.                                                                                                                                                                                                  | Snapshot test.                                                                                                 | S      |

**D architecture (2026-12-14, principal architect; binding for D1–D7).**

- **Plan drift:** the default milestone times are set in `createIncident` (`milestones: {impactStart: start, detected: start, declared: now}`), not at l.645/654. There is no `incident.v3.json` fixture yet. `setFields` must log when a change is committed (on blur or Save), not on each keystroke. `reopenIncident` discards the closure. `removeAction` hard-deletes, so an A5 union-by-id merge would bring a removed action back; it needs a tombstone. `milestoneRules.severityChanges` parses the system entry text, so that text must not change. "Full review" in the code is `ClosureKind 'complete'`. `parseIncidentExport` accepts only `ai-agent.incident/v1`, so **export changes are additive with no schema-string bump** (this replaces the B2 note that "stamping environment.label needs an export-schema v bump").
- **Amended (2026-12-14, architect):** `INCIDENT_VERSION` **stays at 3 through S0 and S1**. S2 bumps it to 4 **in the same commit** that wires `migrateIncidentV4` into every load path, including import (the guard is `versionOf(record) < 4`). **Rule: a schema version bump always lands in the same commit as its load migration; never bump ahead of the migration** (`stamp()` would mark unmigrated records as migrated).
- **Originally: one bump, `INCIDENT_VERSION` 3→4, in slice S0 alone:** S0 adds every optional type, the `incident.v3.json` and `incident.v4.json` fixtures, the load migration, the merge rules and the export stamps, and changes no behaviour. Later slices only write these fields.
- **D1:** from v4, `createIncident` sets only `declared`, plus `impactStart` when the declarer typed a time; an unset field means unconfirmed. Migration on load for v<4: `impactStart` and `detected` count as confirmed only if an unstruck `setMilestone` system entry exists; otherwise the value moves to `unconfirmedMilestones?: {impactStart?, detected?}` and nothing is deleted. A value of 0 counts as unset. `metrics()` and `meanMetrics()` gain `unconfirmed`. The AAR prints "unconfirmed", plus the legacy value where one exists. `closeChecklist` gains a `times` check for `complete` and `external` closures.
- **D2:** milestone completions use `recordedAt`. An entry is backdated when `recordedAt − at > 5 min`, and it is flagged. A `done` mark for a comms rule needs `detail` (the sent text); a human comms entry counts as its own text.
- **D3:** audit entries are timeline entries, not a separate array. `TimelineEntry.change?: {field, old?, new?, reason?}`, with `field` one of: `services`, `impact`, `workItemId`, `severity`, `roles.ic`, `action.removed`, `reopen`, `review.draft`, `review.signoff`, `itsm.*`, `handover`. Every new entry gains `utcOffsetMinutes`. `old` and `new` are clipped to 2,000 characters; `review.draft` stores `{len, sha}`. Change entries can't be struck. Reopen pushes the old closure onto `previousClosures[]` (union by id). `ActionItem` gains `removedAt` and `removedBy` (on merge, removed wins). The AAR shows the actor for system entries and gains a "Struck entries" appendix built from `strikeHistory`.
- **D4:** `Review` gains `draftedBy`, `lastEditedBy`, `lastEditedAt` and `signoffOverride?: {reason, by, at}`. If the signer's name (trimmed, case-folded, spaces collapsed) matches the drafter or the last editor, sign-off needs a reason of at least 10 characters, logged as `review.signoff`. **Limit:** this compares declared names, not authenticated identity; the UI and docs say so.
- **D5:** `Incident.itsm?: {incident?, change?: string[], problem?, changeRelated?: 'yes'|'no'|'unknown'}`. A `complete` close needs `itsm.incident` and `changeRelated`, plus at least one change ref when the answer is `yes`. The merge unions `change[]`; the other fields use `mergeField`.
- **Exports:** the incident export gains `environment: {label}` (the embedded `incident.v` is the version signal). The worklog/v1, ADO and backup exports also gain `environment`, with no new schema version.
- **D6:** the bundle is the incident export plus `handover: {id, from, at, summary: {openEscalations, overdueMilestones, roles}}`, and it imports through A5 unchanged. The outgoing IC logs "Handed over by X". The incoming IC clicks Accept, which runs `setRole('ic')` and writes a `handover` change entry whose id is a hash of `handover.id` and the incoming name, so it is idempotent.
- **Slices, in order:** S0 the schema; S1 D3+D7 (both in `incidentReport.ts`); S2 D1+D2; S3 D4+D5 (S2 and S3 both edit `closeChecklist`); S4 D6 with an e2e test across two browser contexts.

**D6 status (2026-12-14): done (`aa88276`, slice S4).** `src/client/handover.ts`, `theme/AiAgentIncidentPage/Handover.tsx`. **Hand over** (open incidents, needs a name) logs a system entry "Handed over by X." with `change {field: 'handover', old: X, new: null, reason: <handover id>}` and the plain-text summary as `detail`, then downloads `incident-<id>-handover-<timestamp>.json`: the incident export plus `handover: {id, from, at, summary}` (schema string unchanged; `parseIncidentExport` returns `handover` and the import message mentions it). Open escalations are those without `releasedAt` (as in the close checklist); overdue milestones are the `overdue` state of `scheduleOf` at the handover time. **No new stored field:** the pending handover is derived from the timeline (a handover entry whose id has no acceptance entry), and the banner shows the entry's `detail`. Accept calls `setRole('ic')` and logs "B accepted handover from A." with `change {field: 'handover', old: A, new: B, reason: <handover id>}` and id `handover-<hashId(handover.id|normalised name)>`, so repeating it is a no-op. The outgoing IC is not offered Accept. Merge: an acceptance entry on either side decides `roles.ic` with no conflict entry, so a stale bundle imported again is a no-op. The AAR summary table lists handovers and who accepted. Counts: 819 unit, 134 e2e, 100 a11y.

**D4 and D5 status (2026-12-14): done (`2181dd8`, slice S3).** `commitReviewDraft` (on textarea blur and when an AI draft finishes) sets `draftedBy` on the first text or a new AI draft and `lastEditedBy`/`lastEditedAt` on each committed change. It logs `review.draft` with `{len, sha}` only, never the text. `signoffNeedsOverride` requires a reason of at least 10 characters when the signer matches the drafter or last editor (trimmed, NFKC, case-folded, spaces collapsed) **or when any of those names is missing** (including drafts from before S3), because separation can't be shown. The button stays disabled until the reason is long enough. Withdrawing a sign-off clears the override and is logged. The AAR shows the review trail ("Names are as typed, not verified.") and the override reason. ITSM card: incident, "Related change?" (yes/no/unknown), change refs (at most 20) and problem; each value is capped at 200 characters and shown as text, never a link. Changes are logged as `itsm.*`. `closeChecklist` adds an `itsm` check for complete closures only, so a full review has 9 checks. `hashId` moved into incident.ts. The plugin README notes the typed-name limit. No version bump. Counts: 807 unit, 133 e2e, 98 a11y.

**D1 and D2 status (2026-12-14): done (`3353d90`, slice S2).** `INCIDENT_VERSION` is 4, bumped in the same commit that wires `migrateIncidentV4` into the store's `read` (load, reload, update, import record), `parseIncidentExport` and both sides of `mergeIncident`. There is no backup-restore code yet; **any restore built later must call `migrateIncidentV4`**. The migration's confirmation rule matches `setMilestone`'s text, and a test pins the prefixes. `metrics()` returns `unconfirmed`; `meanMetrics()` leaves those incidents out and counts them ("n unconfirmed"). The AAR, Report tab, trends, Detail clock, IncidentClock and list row show "unconfirmed" (with the legacy value where there is one). A "Confirm HH:MMZ" button confirms a legacy value. `closeChecklist` has a `times` check for complete and external closures. The export keeps `metricsMs` numeric and adds `metricsUnconfirmed` (additive).
D2: completions use `recordedAt`; backdated completions say "(backdated)". `needsSentText(rule)` applies to comms rules: Mark done asks for the sent text, the navbar's quick Mark done is hidden for comms, and `/done <rule> <text>` takes the text.
**Architect rulings:**

- Textless comms done marks from before v4 are flagged `legacyNoText` by the migration and still count, shown as "marked done before sent text was required", so history isn't rewritten.
- A human comms entry counts as its own sent text unless it has no `detail` and **every** sentence matches `PROMISE`, so "…Will post another update at 14:00." still counts.

Counts: 789 unit, 131 e2e, 96 a11y.

**D3 and D7 status (2026-12-14): done (`96d0324`, slice S1).** Field changes are logged at commit points (blur, select, Remove, Reopen) as system entries with the actor and `change` (`roles.${string}` added to `ChangeField`). `setFields` logs only when given an actor; title and `chatId` are not logged. The severity entry text is unchanged, so `severityChanges` still works. `liveActions()` skips tombstones in the close checklist, the AI prompt, the report, the AAR, the suggested-actions filter and import counts. Exports keep tombstones. The previous-closure id is deterministic (`closure-<closedAt>-<hash>`). Change entries can't be struck (`canStrike`). The AAR adds "Removed actions", "Previous closures" and "Appendix: struck entries". Report times are `HH:MM:SSZ` with "† recorded …" on rows backfilled more than 5 minutes. The report is all UTC, so `utcOffsetMinutes` is stored but not shown. Also: the abandoned-closure report is now masked, and the 0.55-opacity entry buttons (a contrast failure) are gone. Counts: 767 unit, 128 e2e, 92 a11y.

**Workstream D QA (2026-12-14): done.** An Opus review of `fcc8bf2..aa88276` (S1–S4 and the F docs) found 4 major issues, 4 minor issues and nits. They were fixed in `6dffc46`; two re-checks led to `21f76d3` and `802204a`. The F docs had no factual errors.

- **IC on merge:** the latest `roles.ic` or handover-acceptance entry by `recordedAt` (falling back to `at`, with the id as tie-break) decides, so a stale handover bundle can't undo a handback.
- **Sign-off on merge:** the sign-off and its override move as one unit with the winning draft. Each side's sign-off is dropped only if that side edited after signing, so the result doesn't depend on import direction. The latest withdrawal in either timeline removes any sign-off made at or before it. Architect-level choice by QA: the earlier sign-off still wins when both sides signed.
- **Escalations:** they record `recordedAt` (optional, additive, no version bump), and backdated ones are flagged.
- **Comms sent-text rule:** this is a heuristic. A clause counts as sent when it has a past-tense send verb and none of not/no/yet/will/to be/going to/soon/shortly/n't in the three words before it. Clauses split at `.!?;:()`, newlines, commas, " - " and " and ". Future-passive notes ("will be updated") are promises. The cases are pinned in `test/d7qa.test.ts`. **Pilot feedback should check for false results.**
- **Other fixes:** mask before clipping in `brief()` and the AAR change sentences; struck textless done marks are also flagged `legacyNoText`; handover names use the 80-character role clip; import counts skip removed actions.
- **Accepted as is:** an imported v4 entry can carry `legacyNoText` (anyone who can write an import file can forge more than this).
- **Known flake:** `e2e/outage.spec.ts` "slow (20 s)" failed once under load and passed 50 out of 50 when run alone.
- Counts: 858 unit, 134 e2e, 102 a11y.

### E. Writer feedback loop (minimum)

| ID    | Work                                                                                                                                                                                                                                                                                                                                                                                                                             | Acceptance criteria                                                                                           | Effort |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| ✅ E1 | **Doc revision in the index.** Each `DocPage` gains `sourcePath`, `lastUpdatedAt`, `commit` and `editUrl`. Enable `showLastUpdateTime` and `editUrl` in the example. Agent answers log their cited URLs and the index version.                                                                                                                                                                                                   | The owner email, notes and AAR "procedures used" rows all show the revision.                                  | S      |
| ✅ E2 | **Report a problem on any page.** Readers can flag a heading or step as wrong, outdated, missing or unclear without starting a run or incident. The report is delivered through a configurable template: mailto, a Git issue URL or an ADO work-item URL. A "This answer was wrong" action on agent replies pre-fills the question, the answer and its sources.                                                                  | The report carries the page, anchor, kind, text, masked output, reporter and revision. An e2e test covers it. | M      |
| ✅ E3 | **Owner email that is complete and correctly routed.** For an included step it names the **source file**, not the generated copy. It includes the step deep link, the reporter, an output excerpt and the revision. If no owner address is found, the user is told and nothing is dropped silently (`ownerEmail.ts:99`).                                                                                                         | Unit tests.                                                                                                   | S      |
| ✅ E4 | **Ownership and review (D5).** Add a `docsOwner` site option (an email or alias). The indexer resolves each doc's owner as front matter `owner`, then its procedure's owner, then `docsOwner`. Read the optional `lastReviewed` and `reviewCadence` (e.g. `90d`). The build prints an info summary (docs that rely on the default owner, overdue reviews, unresolved `include::` at `procedure.ts:79`) and never fails on these. | Unit tests cover owner resolution. The owner email always has a recipient.                                    | S      |

**E1/E4 status (2026-12-13): done** (`eda37c9`, committed together with G1/G4).

- `DocPage` gains these optional fields: `sourcePath`, `lastUpdatedAt` (content-docs metadata as ISO; it needs `showLastUpdateTime`), `commit` (`src/node/revision.ts`: `git log -1 --format=%h -- <file>`, at most 8 calls at a time with a 5s timeout; a missing git or a non-repo gives no commit and never fails the build; in a shallow clone every file gets the boundary commit), `editUrl` (stored only and not yet rendered; any future link goes through `safeHref`), `ownerSource`, `lastReviewed`, `reviewCadence` and `reviewDue`. Because `commit` is part of the manifest, the index version changes when a doc's last commit changes.
- `src/node/ownership.ts`: the owner comes from the front matter `procedure.ownerKey` (default `owner`), then the procedure (only when the procedure's own owner came from front matter), then the new `docsOwner` option. Invalid values fall through to the next source. `lastReviewed` is `YYYY-MM-DD`; `reviewCadence` is `90d`/`12w`/`6m`/`1y`. `postBuild` prints an `[ai-agent] docs ownership and review` summary (default owner, no owner, overdue, invalid cadence or date, unresolved `include::` steps), and it never fails the build.
- **Stored schemas changed (additive):** `INCIDENT_VERSION` is now 3 (agent entries gain `citedUrls` (at most 20 indexed site pages) and `indexVersion`; pins and annotations gain `revision`), and `RUN_VERSION` is now 2 (`RunNote.revision`). The fixtures `incident.v2.json` and `run.v1.json` are in the load test. `ai-agent.worklog/v1` and the ADO export are unchanged. `e2e/strike.spec.ts` now expects `v: 3`.
- The owner email ("Revision: rev …, updated …"), the notes and the AAR "Procedures used" rows show the revision (`client/revision.ts`). With `docsOwner` set, every doc has a recipient. The example site sets `docsOwner`, `showLastUpdateTime` and `editUrl`.

**E2 status (2026-12-14): done** (`8eff23d`).

- The `feedback` option is off unless set. `{target: {kind: 'mailto', to?}}` sends to the doc's resolved owner (E4), or to `to`; `{kind: 'url', template}` takes an http(s) template with `{title}`, `{body}`, `{page}` and `{kind}` (the README has GitHub and ADO examples). The target is build config. **An environment-specific tracker would belong in the env or services file later.**
- UI: one "Report a problem" ghost button at the end of each docs article. It mounts without a run or incident, adds no clutter at 390px, and is reached by Tab only after the page content. `ReportDialog` (native `<dialog>`) has a Section select (the h2/h3 headings, preselected from the hash), kind radios, a required "What's wrong?" field, the output (with `SecretWarning`), the reporter, and the read-only page, anchor and revision. "This answer was wrong" appears under each finished agent reply, pre-filled with the question, the masked answer, the sources (`citedUrls`) and `getIndexVersion()`.
- `client/problemReport.ts`: `buildProblemReport` masks first and then truncates. A URL target stays under 7,000 characters (cut with a marker) and a mailto under `MAILTO_MAX` 1,800 (a compact report); in both cases the full report is copied. With no owner address, or an unsafe template, "Copy report" becomes the primary action. Nothing is stored.
- Tests: `test/problemReport.test.ts`; `e2e/report.spec.ts` (6 tests: the mailto href fields, the answer action, the keyboard flow, the 390px fold); a11y cases for the dialog. The `url` target is covered by unit tests only.
- Counts after E and G: 656 unit, 121 e2e, 86 a11y.

**E3 status (2026-12-14): done.** `d76f41c` routes the owner email per step (source file, step link, step revision), adds the reporter (`incidents.actor()` or "(not set)"), masks the excerpt and then truncates it (40 lines or 2,000 characters), and falls back from the step owners to the procedure owner. With no address it says so and keeps the draft (Copy, and a mailto with an empty To). `mailtoPlan` keeps the encoded link under 1,800 characters with a compact draft and copies the full text. Finished in `8eff23d`: `copyOf` (the original's permalink, set by `resolveProcedures` from the `include::` line and copied onto the step `DocPage`) replaces the file-name heuristic, which was removed because the manifest always ships with its build. `ProceduresUsed` and the work-log page pass the recorded `output` notes as `evidence`. `OwnerEmail` waits for the docs index before drafting; it used to draft too early and miss the source and link. `e2e/closeout.spec.ts` checks the excerpt, the source file, the step link, the reporter, and that the excerpt is masked.

### G. Environment services (tools menu)

Each environment has its own vCenter servers, service manager and other tools. A second server-side file, `ai-agent.services.json`, lists them ([Appendix D](#appendix-d-services-file-ai-agentservicesv1)). It uses the same `_env/` folder, cache rules and loader as the environment file (B2), and works with AI on or off.

| ID    | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Acceptance criteria                                                                                       | Effort |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------ |
| ✅ G1 | **Loader and schema.** Fetch `<baseUrl>_env/ai-agent.services.json` (option `servicesFile`) with `no-cache`, and validate it against the shipped `schemas/ai-agent.services.v1.json`. `validate-env` checks both files. Invalid items are skipped and reported in `/about`. The rest still show. URLs must be `http(s)` (A6).                                                                                                                                                                                                                                                                          | Unit tests cover a valid file, a missing file, a bad URL and an unknown icon.                             | S      |
| ✅ G2 | **Navbar icon and dropdown.** Add an "Environment tools" icon next to the agent and tracker icons. Its dropdown lists pinned items first, then each group, with a filter box when there are more than 10 items, and ends with "All services →". Each link opens in a new tab (`target="_blank" rel="noopener noreferrer"`), shows an external-link mark, and says "(opens in new tab)" to screen readers. The dropdown follows the keyboard menu pattern (arrows, Esc, focus return). If the file is missing or empty, the icon is hidden. It is reachable from the mobile menu at narrow widths (C2). | Covered by e2e and the axe pass in light and dark. All styling uses the `--ai-agent-*` tokens and Button. | M      |
| ✅ G3 | **`/services` page.** A dedicated route (option `services.routePath`) with the environment label in the header. It shows groups as sections of cards (icon, name, description, tags, host), filtering by text and tag, and the same new-tab behaviour. If no file is configured, it says "No services are configured for this environment" and points to the deployment doc.                                                                                                                                                                                                                           | e2e and axe pass. A deep link such as `/services?q=vcenter` pre-fills the filter.                         | M      |
| ✅ G4 | **Icons.** Ship a small set of built-in generic icons (`server`, `cluster`, `storage`, `network`, `database`, `ticket`, `monitor`, `chart`, `terminal`, `shield`, `backup`, `book`, `mail`, `link`) as inline SVG that follows the theme. An item may instead name an image under `_env/` (same origin, so it works air-gapped and with CSP `img-src 'self'`). Remote icon URLs are rejected. Unknown or missing icons fall back to `link`.                                                                                                                                                            | Unit tests cover the icon resolution rules.                                                               | S      |

**G1/G4 status (2026-12-13): done** (`eda37c9`).

- `src/shared/servicesFile.ts` `parseServicesFile()` is used by both the browser and `validate-env`. The whole file is invalid for a bad root, a wrong `schema`, or `groups` that isn't a list. A group is skipped for a missing name or non-list items, and a group left with no valid items is dropped. An item is skipped (and reported with its path) for missing fields, a bad or duplicate `id`, a URL that isn't http(s), credentials in the URL, a secret-looking query parameter, over-length text, bad tags or pinned. A bad icon only drops the icon, which falls back to `link`.
- `schemas/ai-agent.services.v1.json` and `schemas/examples/ai-agent.services.example.json` ship with the package. `test/servicesFile.test.ts` runs 30 fixtures through both the parser and ajv; the parser's per-item tolerance is the documented difference. `validate-env` detects the kind from `schema`, exits 1 on any problem, and prints a summary.
- `client/servicesStore.ts` and `useServices()` mirror `envStore` (`no-cache`, a 10s timeout, an HTML catch-all counts as missing) and work whether AI is on or off. `/about` gains an "Environment services" section (status, count, skipped items). There is a new `servicesFile` option. The build fails if the services file ends up in `build/`. CI validates the example, and checks that the CLI rejects `e2e/env/ai-agent.services.json` (which has a deliberately bad item).
- G4: `classifyIcon`/`resolveServiceIcon` accept one of the 14 built-in names, or `_env/<path>.(svg|png|webp|jpg|jpeg|gif)` (lowercase, with no `..`, `//`, `\`, query or fragment), which goes through `sameSitePath`. Remote values are rejected, and unknown names fall back to `link` with a reported problem. `serviceIcons.tsx` provides `BuiltinServiceIcon` (with `currentColor`) and `ServiceIcon`, ready for G2 and G3.
- The smoke scripts don't check the services file yet.
- Tests: `e2e/services.spec.ts` (6 tests); an a11y case for the `/about` services section (ok with a skipped item, missing, invalid). Counts: 610 unit, 97 e2e, 82 a11y.

**G2/G3 status (2026-12-14): done** (`501837d`).

- G2: `EnvToolsMenu.tsx` uses the WAI-ARIA menu-button pattern (`aria-haspopup="menu"`, roving focus with arrows, Home and End; Esc returns focus; Tab closes; no type-ahead). Pinned tools are listed once, under "Pinned", then each group (`role="group"`), with "All services →" as the last item. Above 10 tools a filter input sits outside the `role="menu"` and gets focus on open. `ServiceLink.tsx` runs links through `safeHref` and also requires http(s), so an unsafe URL renders as text. Links use `target="_blank" rel="noopener noreferrer"` with an external mark and "(opens in new tab)". The menu is hidden unless the file is ok and has items, and it is hidden below 997px, where `MobileMenuItems` has an "Environment tools" link to `/services`.
- G3: the `services.routePath` option (default `/services`, always registered, in the default `excludeRoutes`). The header shows the file's `title` or "Environment tools", plus the environment label. Cards sit in a grid; the text and tag filters (`aria-pressed`) sync with `?q=` and `?tag=` through `replaceState`; a polite count. Missing or empty: "No services are configured for this environment." plus a link to `docs/deployment.md` on GitHub (**F3 must create that file**). Invalid or error: a link to `/about`. The pure logic is in `client/servicesFilter.ts`.
- Tests: `test/servicesFilter.test.ts`, `e2e/services-ui.spec.ts`, and a11y cases (the menu, the page states, and the narrow menu entry at all three widths). Counts: 634 unit, 114 e2e, 84 a11y.

**Workstreams E and G QA (2026-12-14): done.** An Opus review of `10308cf..7d7a925` found no blockers, 1 major issue (the answer context was cut before it was masked, so part of a token leaked), 9 minor ones and some nits. They were fixed in `3e45254`. The re-check found 2 major regressions in those fixes (the single-pass git log dropped docs outside `siteDir`; the secret-param regex missed `authorization` and rejected `sortKey`/`publicKey`), and those were fixed in `a385631`.

- Revisions (`node/revision.ts`): one `git log --cc --no-renames --name-only` from the repository top level, mapped back to the source paths. **A shallow clone records no commit**, and the build summary says "commit not recorded: shallow clone (use a full clone, e.g. actions/checkout fetch-depth: 0)", so the index version doesn't change on every build. A git failure is reported, not silent. **F3 must document full clones for deploy builds.**
- Services: `isSecretParam()` uses token-boundary matching (`key` and `code` only when qualified) and also checks fragments. An icon path may contain no `%` (in the parser and the schema).
- Feedback and email: mask, then clip, everywhere; `docsOwner` is in `ClientConfig` as the last recipient fallback (split on commas, semicolons and spaces); recipients resolve in tiers and skip owners with no address; OwnerEmail drafts without the index after 5s and re-drafts or offers "Refresh draft" when it arrives; a malformed hash doesn't block the report dialog.
- The EnvToolsMenu returns focus to its button; `/services` follows every client-side navigation; `parseReviewDate` rejects impossible dates.
- Counts after E, G and S0: 743 unit, 127 e2e, 90 a11y.

### F. Documentation for go-live

| ID    | Document                                                                                                                                                                                                                                                                                                                                                                                                       | For              | Effort |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------ |
| ✅ F1 | `docs/security/threat-model.md` (STRIDE: key theft, prompt injection, link exfiltration, shared machine), the data-flow diagram, data classification ("what may be pasted"), retention per store, and "local records are working notes, not the system of record"                                                                                                                                              | Security board   | M      |
| ✅ F2 | `docs/operations.md`: deploy, rollback, kill switch, smoke check, FAQs for locked keys and 429s, escalation to the proxy team, service owner, on-call rota                                                                                                                                                                                                                                                     | Platform/support | S      |
| ✅ F3 | `docs/deployment.md`: base URL and subpath, cache headers, CSP (A7), IIS/nginx/Apache examples, atomic deploy, and the **environment file**: its shape (Appendix C), where it goes on IIS and Apache, how to validate it, the **services file** (Appendix D), and the air-gapped setup (AI off, no proxy checks)                                                                                               | Hosting          | S      |
| ✅ F4 | `docs/consuming.md`: install source (internal registry or the release `.tgz` with its SHA-256), `.npmrc` proxy settings, exact pinning, upgrade and rollback, and the breaking-change policy (options, swizzle targets and storage are all public API). Supported range: Docusaurus ≥ 3.5 with React 18/19. Note that fresh installs of Docusaurus < 3.10 need an older webpack pinned (see the Phase 0 notes) | Your docs site   | S      |
| ✅ F5 | Authoring kit: runbook and procedure templates with full front matter, a style guide (one action per step, verify, rollback, destructive-step callouts), and a PR review checklist                                                                                                                                                                                                                             | Writers          | S      |

**v0.1.0 exit criteria:**

- Phase 0 and all of Phase 1 are done, and D1–D5 are decided.
- X1–X4 are complete.
- The smoke check is green on the prod host.
- A one-week pilot with 3–5 on-call admins on the real docs runs with no blocker found.

---

**F status (2026-12-14): done.** Docs written by a Sonnet writer and checked against the code: `docs/security/threat-model.md` (F1: the scribe position, a Mermaid data flow, STRIDE, what may be pasted, retention per store), `docs/operations.md` (F2: who runs it, deploy, rollback, kill switch, FAQs, escalation and the proxy team's questions), `docs/deployment.md` (F3: base URL, cache headers, CSP, IIS/Apache/nginx, the env and services files, full-clone builds, air-gapped mode), `docs/consuming.md` (F4) and `docs/authoring/` (F5: templates, style guide, review checklist). Stale statements fixed in the root README (endpoint from the env file), SECURITY.md, the plugin README (un-strike carries over; sessionStorage items) and Appendix B.

- **Untested:** the IIS/Apache/nginx snippets (check on the pilot host), `npm publish ./x.tgz --provenance=false` to an internal registry, and webpack pins for Docusaurus 3.6–3.9.
- **Owner approval needed:** the breaking-change policy in `docs/consuming.md` is marked "Draft: pending owner approval".
- **Not built yet, and the docs say so:** `change: normal|standard` front matter (P2.3); `environment.airGapped` only parsed (AI off comes from `ai.enabled`); the env file's `links.*` and `cmdb.*` are not used by any screen yet. The `.tgz` doesn't include `scripts/` (csp.mjs, smoke): the docs say to copy them from the same release tag.

## Phase 2: v0.2.0, the practices integration. About 3–4 weeks after go-live

| ID    | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Acceptance criteria                                                                                                                                                                               | Effort |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| P2.1  | **Change evidence on runs.** Add `Run.change {ref, windowStart, windowEnd, standard}` and `Run.outcome` (success, failed, backed-out or partial; backed-out needs a reason). Add `deviations[]` and tickable rollback steps (from `## Rollback` or front matter). Add `Run.history[]`, which records unticks.                                                                                                                                                | You can set an outcome on an incomplete run. Ticking a rollback step sets the outcome to backed-out. The ADO export gains these as optional fields.                                               | M      |
| P2.2  | **`ai-agent.change-evidence/v1` export.** Per run, as JSON and markdown, for the CHG record and the PIR. It warns when the actual time falls outside the change window.                                                                                                                                                                                                                                                                                      | Golden schema test.                                                                                                                                                                               | M      |
| P2.3  | **Change ticket prompt (D7 = b).** Add front matter `change: normal\|standard`. On a `normal` doc, naming the run or ticking step 1 asks "Change ticket for this work?". The user can enter a CHG number or choose "No ticket" with a reason, which is logged. A `standard` doc shows a "Standard change, pre-approved" badge and never prompts. The CHG number links through `links.itsmChange`.                                                            | e2e covers the prompt on a normal doc, skip with a reason, and no prompt on a standard doc. The CHG number appears in the run, the work log, the ADO export and change evidence.                  | S      |
| P2.4  | **ITIL incident fields.** Priority as impact × urgency, with a warning when it disagrees with SEV. Detection source. A `cis[]` list with a count. Sites and users. Bridge. Workaround versus permanent fix. A scribe role, and a handover note on role changes.                                                                                                                                                                                              | All the fields appear in the AAR and JSON.                                                                                                                                                        | M      |
| P2.5  | **Problem linkage.** Add `problemRef` and a `problem` closure kind. Add `review.rootCause`, `knownError` and `workaround` fields, plus a **Generate known-error article** download (`type: known-error`, `status: draft`).                                                                                                                                                                                                                                   | The generated file builds in Docusaurus unchanged.                                                                                                                                                | M      |
| P2.6  | **AI grounding.** Highlight any time, host or number in the AAR draft that is not in the record, before sign-off. Root cause needs a human edit or an explicit accept. In agent answers, label fenced commands whose lines are not in the cited chunks "Not from the docs", and make their copy button ask to confirm.                                                                                                                                       | Unit tests with invented values and commands.                                                                                                                                                     | M      |
| P2.7  | **Search quality.** A `search.synonyms` option (VC, VCSA, vmon, HA, PSOD…). Merge partial matches when there are fewer than 5 all-word hits (`engine.ts:145`).                                                                                                                                                                                                                                                                                               | "VC down" and "vmon" return the right runbook first.                                                                                                                                              | M      |
| P2.8  | **Scale.** Put `procedureOf` in the manifest so the tracker stops loading chunks (`hooks.ts:15`). Lazy-load the chunks, the chat code and the incident code. Fetch the index only in the worker, and make the worker load when the plugin comes from `node_modules`: ship a prebuilt, self-contained worker file instead of `new Worker(new URL(...))`, which Docusaurus's ChunkAssetPlugin breaks (found in 0.6). Add a 1,500-page synthetic fixture in CI. | Build under 5 minutes. First chunk at most 1.5 MB gzipped. Search under 300 ms. Main bundle at most 120 KB gzipped over stock Docusaurus. The index is not fetched until search or agent is used. | M      |
| P2.9  | **Review freshness (D5).** When `lastReviewed + reviewCadence` (or a site-wide default cadence) has passed, show a "may be out of date, last reviewed …, owner …" banner, and have the agent mention it when citing. Optional `status: deprecated\|retired` hides retired docs from the agent.                                                                                                                                                               | e2e covers the banner. A doc without the fields shows no banner.                                                                                                                                  | M      |
| P2.10 | **`ai-agent.feedback/v1` export** (notes from incidents and runs, grouped by `sourcePath`) and a `scripts/merge-feedback` tool that turns many users' files into one digest per owner.                                                                                                                                                                                                                                                                       | Merging two users' exports gives a deduplicated digest.                                                                                                                                           | M      |
| P2.11 | **Quality gates.** JSON Schemas for every `*/v1` export, with golden-fixture tests. Vitest coverage of at least 80% on `src/client` and `src/node`, with the untested modules covered (useIncidents, useWorklog, useMilestones, saveNote, worker, searchClient, prompts, config, index.ts). Theme files are covered by component tests or listed as covered by e2e.                                                                                          | CI enforces both.                                                                                                                                                                                 | M      |
| P2.12 | **Cross-links.** Runs gain `incidentId`, entries gain `runId`, and `ActionItem.type` is one of problem, doc-fix or change. Improvement notes get a state (sent, accepted, fixed or rejected).                                                                                                                                                                                                                                                                | Unit tests.                                                                                                                                                                                       | S      |
| P2.13 | A Print procedure view that renders all steps in order with tick boxes.                                                                                                                                                                                                                                                                                                                                                                                      | Print snapshot.                                                                                                                                                                                   | M      |
| P2.14 | **CI picker (D6).** Read `cmdb.items` (or fetch `cmdb.url`) from the environment file. Run labels and incident `cis[]` pick from it, free text still allowed. Exports carry the CI `id`.                                                                                                                                                                                                                                                                     | The same CI id appears in the run, the incident and the exports. With no `cmdb` block, everything is free text as today.                                                                          | M      |

---

## Phase 3: Needs an org decision, or is later

- **O1 Shared store:** a live timeline that several people write to, such as SharePoint/ADO wiki or a ServiceNow API behind an approved proxy. Effort: L. Depends on D2.
- **O2 SSO identity** for actor names, replacing self-typed names. Effort: M.
- **O3 CI picker** fed from the environment file's `cmdb` block, inline or as a URL on the same server (D6). Shared by run labels, incidents and the ADO export. Moved up to **Phase 2 (P2.14)** now that the source is decided.
- **O4 Org-wide trends:** recurrence by CI or runbook (3 or more in 30 days), and a KCS reuse metrics export `ai-agent.kcs/v1`, built from pooled exports. Effort: M.
- **O5 Opt-in local friction log:** zero-result queries, questions per page, skipped steps, sent with the feedback export. Effort: M.
- **O6 Chat "Resolved it" and "Save as KB draft"**, with the question, the answer and the citations. Effort: S.
- **O7 Side-by-side runbook and incident-notes view** at half-screen width. Effort: M.

---

## Execution approach

- **Order:**
  1. Phase 0.
  2. A3 → A5, which the import and D6 need.
  3. The rest of A, B, C and E in parallel.
  4. D after A5.
  5. F alongside everything, finished before the pilot.
- **Every PR:**
  - lint, typecheck, unit, e2e and a11y all green;
  - new UI states get a case in `e2e/a11y.spec.ts` and use the `--ai-agent-*` tokens;
  - schema changes are additive, with a `v` bump and fixtures;
  - Conventional Commit titles.
- **Release gate:** v0.1.0 is cut only after the pilot. Its release notes call out the "scribe, not system of record" position and the data-handling guidance.

## Progress and resume state

_Last updated 2026-12-13. Update this section at the end of every working session._

**Done** (all pushed to `main`; CI, Security, CodeQL and Scorecard are green on each):

| Item          | Commit                          | Notes                                                                                                                                                                      |
| ------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0       | `4a39505`                       | See "Phase 0 status" above.                                                                                                                                                |
| Node 26 floor | `f6a9bc5`                       | Owner decision: `engines >=26`, `.nvmrc` 26, CI unit tests on Node 26 only, and the publish job pins 26. Don't lower it.                                                   |
| A3            | `ac9c50f`                       | `src/client/siteStorage.ts`. Keys are stored as `ai-agent@<baseUrl>:…` (e2e seeds must use `ai-agent@/:…`). Incidents are never purged. See "A3 status".                   |
| A5            | `c91cbdb`                       | `src/client/importMerge.ts`, `theme/AiAgent/ImportFile.tsx`, and the new `ai-agent.worklog/v1` export. See "A5 status".                                                    |
| B1/B2         | `9c10659`                       | Environment file `_env/ai-agent.env.json`, dev-only AI options, `/about`, `validate-env` CLI, `scripts/serve-build.mjs`. See "B1/B2 status".                               |
| A1            | `d7efbeb`                       | `src/client/redact.ts`, `src/client/outbound.ts`; every outbound path masked; `SecretWarning`. See "A1 status".                                                            |
| A2            | `a9c7e47`                       | Clear all AI data and backup on `/about`, key re-check on load/focus. See "A2 status".                                                                                     |
| A8            | `5676c26`                       | Strike/restore history on timeline entries (`INCIDENT_VERSION` 2); merges carry it. See "A8 status".                                                                       |
| A6            | `99c645c`                       | `src/client/urls.ts`, `SafeLink`; model, stored and imported links made safe. See "A6 status".                                                                             |
| A4            | `492af37`                       | `src/client/durability.ts`: persist() on first record; SEV1/2 export reminder (`incident.exportReminderMinutes`). See "A4 status".                                         |
| A7            | `cf8764c`                       | `scripts/csp.mjs`, `serve-build --csp`; every e2e runs under the CSP; `e2e/csp.spec.ts`. See "A7 status".                                                                  |
| B6            | `bdf7aff`                       | `scripts/smoke.sh` and `scripts/smoke.ps1`, run in CI against the preview server; `docs/operations.md`. See "B6 status".                                                   |
| B3            | `00bda20`                       | `/about` Diagnostics (SHA, build time, index version, last error, masked Copy diagnostics); `redact.ts` scrubs the literal key on every outbound path. See "B3 status".    |
| B7            | `8d6da90`                       | `IndexLoadError` (index failures never blame the LLM/CORS); a distinct banner headline per error kind. See "B7 status".                                                    |
| B4            | `ee83156`                       | `llm/resilience.ts`: timeouts, one retry, Retry-After; slow state and Cancel; one-deep question queue; new mock modes. See "B4 status".                                    |
| B5            | `9d9d457`                       | `client/freshness.ts`, `DocsUpdatedNotice`; pointer re-read on a hashed-file 404; deploy-side retention documented. See "B5 status".                                       |
| B QA          | `00dfb25`, `c5878c2`            | Workstream B review: masking order, queued `/next`, focus and announcements, smoke-script hardening. See "Workstream B QA".                                                |
| C1/C3         | `f7e92ce`                       | Top doc matches on failure or slow runs; key modal on first AI use (`onboarding` default is now `on-demand`). See "C1/C3 status".                                          |
| C4/C5         | `c1c3fce`                       | `helpCatalog.ts`, `/help`, `?` `HelpDialog`, on-call quick-start doc; one note-controls toggle per page. See "C4/C5 status".                                               |
| C2            | `750fcc6`                       | `MobileMenuItems.tsx`; the SEV pill stays in the collapsed bar; full-width sheets; overflow fixes; `e2e/narrow.spec.ts`. See "C2 status".                                  |
| C QA          | `fa9f530`, `233e7b2`            | Workstream C review: theme-common is a required peer, axe at three widths, guarded hits, alert split, dialog Esc. See "Workstream C QA".                                   |
| E1/E4, G1/G4  | `eda37c9`                       | Doc revision and ownership in the index (`INCIDENT_VERSION` 3, `RUN_VERSION` 2); services file loader, schema and icons. See "E1/E4 status" and "G1/G4 status".            |
| G2/G3         | `501837d`                       | `EnvToolsMenu.tsx`, `/services` page, `client/servicesFilter.ts`. See "G2/G3 status".                                                                                      |
| E2/E3         | `d76f41c`, `8eff23d`            | Owner email per step with an exact `copyOf` source and masked excerpts; Report a problem and "This answer was wrong" (`feedback` option). See "E2 status" and "E3 status". |
| E+G QA        | `3e45254`, `a385631`            | Workstream E and G review: mask before clipping, shallow-clone commits, token-based secret params, owner email fallbacks. See "Workstreams E and G QA".                    |
| D S0          | `3c0d39c`                       | The optional D fields, `migrateIncidentV4` (not wired), merge rules, export `environment.label`; `INCIDENT_VERSION` stays 3 until S2. See "D architecture".                |
| F1–F5         | `9334d24`                       | Go-live docs: threat model, operations, deployment, consuming, authoring kit; stale README/SECURITY statements fixed. See "F status".                                      |
| D S1 (D3, D7) | `96d0324`                       | Audit log with actors, action tombstones, kept closures, AAR appendices, report times to the second. See "D3 and D7 status".                                               |
| D S2 (D1, D2) | `3353d90`                       | v4 with the load migration, unconfirmed times, the `times` close check, recordedAt compliance, backdated flags, sent text for comms. See "D1 and D2 status".               |
| D S3 (D4, D5) | `2181dd8`                       | Separate sign-off with a logged override reason; ITSM refs with a complete-close check. See "D4 and D5 status".                                                            |
| D S4 (D6)     | `aa88276`                       | Handover bundle: summary, Accept with an idempotent entry, acceptance decides `roles.ic` on merge. See "D6 status".                                                        |
| D QA          | `6dffc46`, `21f76d3`, `802204a` | Workstream D review: IC and sign-off merge rules, escalation recordedAt, the comms sent-text heuristic, mask before clip. See "Workstream D QA".                           |

**Next, in order:**

1. **Pre-pilot QA**: one Opus pass over the whole release candidate (install from the packed `.tgz` into a fresh site, the docs, and the smoke script), then the pilot.
2. The pilot, which needs the owner (see "Waiting on the owner").
3. **F (docs)** alongside, finished before the pilot. `docs/operations.md` already has the smoke check and the index deploy order (F2/F3).

**Waiting on the owner** (outward-facing: ask, never do):

- The Release workflow fails until "Allow GitHub Actions to create and approve pull requests" is on, or a `RELEASE_PLEASE_TOKEN` secret is added.
- Don't merge the 0.1.0 release PR before the pilot. Remove `release-as: 0.1.0` from `release-please-config.json` after v0.1.0.
- The Dependabot npm updater failed. Its log needs repo write access to read.
- Approve or edit the draft breaking-change policy in `docs/consuming.md`.
- npm publish, releases, tags and repo settings all need the owner's approval.

**Working notes:**

- `gh` is not logged in. Push with `git push git@github.com:pulkjr/docusaurus-plugin-ai-agent.git main`. Read CI status from the public API, e.g. `curl -s "https://api.github.com/repos/pulkjr/docusaurus-plugin-ai-agent/actions/runs?head_sha=<sha>"`.
- Never use port 3000; e2e serves the build on 3210 through `scripts/serve-build.mjs` (with `_env/` → `e2e/env/`). Run `npm run build` before `npm run test:e2e` and `npm run test:a11y`.
- Consumer test: `TMPDIR=<scratch> npm run test:consumer -- --docusaurus '^3'`, and `--docusaurus 3.5.2 --webpack 5.94.0`.
- Browser code may only spread real arrays; use `Array.from` for everything else (`test/looseSpread.test.ts` enforces this).
- Workflow linters: `actionlint` and `uvx zizmor .github/workflows`. The 2 low zizmor findings were there before and are known.

## Appendix A: Questions for the proxy team

1. Is CORS allowed for our exact dev, test and prod origins? Specifically:
   - `Access-Control-Allow-Origin` set to the origin, not `*`;
   - `Allow-Methods: GET, POST, OPTIONS`;
   - `Allow-Headers: Authorization, Content-Type, Accept`;
   - `Max-Age` of at least 600;
   - `Expose-Headers: Retry-After` (B4: without it the browser can't read `Retry-After`, so the client falls back to a 2–5s wait);
   - preflight requests that need no auth.
2. Is auth `Authorization: Bearer <user key>`? What are the key lifetime, rotation and idle lock? What status code and body does a locked key return (for `keyLockedMatcher`)? Is the key ever echoed in an error body?
3. Is SSE passed through unbuffered (`X-Accel-Buffering: no`, no gzip on `text/event-stream`)? Does SSL inspection buffer it on the client path?
4. What are the rate limits per key and per model? Is `Retry-After` sent on a 429? What are the idle and upstream timeouts?
5. Which models support `tools`? Is `/models` scoped to the key? Is there a lightweight key-check path?
6. What prompt and response data is logged, and for how long? Who can access it? Which data classifications are approved (hostnames, IPs, people's names, incident details)?

## Appendix B: Requirements for the hosting team

- Serve under the `baseUrl`. Plugin routes (`/incident`, `/worklog`, `/chat`, `/search`, `/about`, `/services`) are built as static `index.html` files, so no client-route fallback is needed.
- Cache headers:
  - `assets/**` and the hashed `ai-agent/*.json` files: `public, max-age=31536000, immutable`;
  - HTML, `ai-agent/index.json` and the environment file (`_env/ai-agent.env.json`): `no-cache`.
- Gzip or brotli for `.js` and `.json`. Atomic deploys that keep the previous release's hashed files for at least 24 hours.
- Use the CSP from A7, with `connect-src` set to self plus the proxy host.
- On IIS: a `.json` MIME type and trailing-slash rewrites.
- Ops can edit the environment file (`_env/ai-agent.env.json`) without a deploy.
- Serve the **services file** from the same `_env/` folder (Appendix D), with the same `no-cache` rule.
- Map the **environment file** into the site at `<baseUrl>_env/ai-agent.env.json`, from a folder **outside** the deploy folder, so deploys never overwrite it (Appendix C). Serve it with `no-cache` and `application/json`.

## Appendix C: Environment file (`ai-agent.env/v1`)

The same build is deployed everywhere. Each web server holds one JSON file with that environment's settings. The file is not in source control, and the build refuses to ship one.

**Where it goes.** The plugin fetches `<baseUrl>_env/ai-agent.env.json`. The path can be changed with the `envFile` plugin option. Map `_env/` to a folder outside the deployed site:

- **IIS:** add a virtual directory `_env` under the site, pointing at, for example, `D:\ai-agent-config\`. In that folder's `web.config`, set `Cache-Control: no-cache` and the `.json` MIME type.
- **Apache:** `Alias "/docs/_env/" "/etc/ai-agent/"` plus a `<Directory "/etc/ai-agent">` block with `Require all granted` and `Header set Cache-Control "no-cache"`.

**Shape.** Every field is optional except `schema`. Unknown fields are ignored, which keeps later versions additive.

```json
{
  "schema": "ai-agent.env/v1",
  "environment": { "name": "prod-boston", "label": "PROD · Boston", "airGapped": false },
  "ai": {
    "enabled": true,
    "endpoint": "https://llm-proxy.corp.example/v1",
    "chatModel": "gpt-4.1-mini",
    "modelAllowlist": ["gpt-4.1-mini", "gpt-4.1"],
    "embeddingModel": "text-embedding-3-small",
    "apiKeyCheckPath": "/models",
    "apiKeyHelpUrl": "/docs/ai-agent/api-key",
    "apiKeyUnlockUrl": "https://llm-proxy.corp.example/unlock",
    "message": null
  },
  "links": {
    "itsmIncident": "https://itsm.corp.example/incident/{id}",
    "itsmChange": "https://itsm.corp.example/change/{id}",
    "itsmProblem": "https://itsm.corp.example/problem/{id}",
    "adoWorkItem": "https://ado.corp.example/Ops/_workitems/edit/{id}",
    "docIssue": "https://github.example/ops/docs/issues/new?title={title}&body={body}"
  },
  "cmdb": {
    "items": [
      {
        "id": "CI0012345",
        "name": "prod-cl01",
        "type": "vSphere cluster",
        "service": "Boston VMware"
      }
    ],
    "url": null
  },
  "minPluginVersion": "0.1.0"
}
```

**Rules:**

- **No secrets.** Anyone who can open the site can read this file. API keys stay in each user's browser.
- `ai.enabled: false`, or a missing or invalid file, turns every AI feature off. Search, the work log and incidents keep working. This is the kill switch and the air-gapped setting.
- `ai.message` shows a banner to every user, for example "LLM proxy maintenance until 14:00 UTC".
- `ai.endpoint` must be `https`, except for localhost.
- `environment.label` is shown in `/about` and in exports, so records say which environment they came from.
- `cmdb.url` may point at a larger CI list on the same server instead of using `items` inline.
- The site's CSP `connect-src` on each server must include that environment's `ai.endpoint` host.
- `minPluginVersion` lets ops refuse to enable AI on an out-of-date build.
- Validate a file before deploying it with `npx docusaurus-plugin-ai-agent validate-env ai-agent.env.json`. The JSON Schema ships in the package at `schemas/ai-agent.env.v1.json`.

## Appendix D: Services file (`ai-agent.services/v1`)

This file lists the tools of one environment: vCenter servers, service manager, monitoring, backup consoles and so on. It sits next to the environment file at `<baseUrl>_env/ai-agent.services.json`, outside source control. The path can be changed with the `servicesFile` option.

```json
{
  "schema": "ai-agent.services/v1",
  "title": "Boston environment tools",
  "groups": [
    {
      "id": "virtualization",
      "name": "Virtualization",
      "items": [
        {
          "id": "vcenter-bos-01",
          "name": "vCenter BOS-01",
          "url": "https://vcenter-bos-01.corp.example/ui/",
          "description": "Prod Boston compute clusters",
          "icon": "cluster",
          "tags": ["vmware", "prod"],
          "pinned": true
        },
        {
          "id": "vcenter-bos-02",
          "name": "vCenter BOS-02 (DR)",
          "url": "https://vcenter-bos-02.corp.example/ui/",
          "icon": "_env/icons/vcenter.svg",
          "tags": ["vmware", "dr"]
        }
      ]
    },
    {
      "id": "itsm",
      "name": "Service management",
      "items": [
        {
          "id": "service-manager",
          "name": "Service Manager",
          "url": "https://itsm.corp.example/",
          "icon": "ticket",
          "pinned": true
        }
      ]
    }
  ]
}
```

**Rules:**

- `schema`, `groups[].name`, `items[].id`, `items[].name` and `items[].url` are required. Everything else is optional, and unknown fields are ignored.
- `id`s are unique and stable. They will let runbooks and incidents refer to a tool by id later, without hard-coding a host.
- `url` must be `http` or `https`. Links always open in a new tab.
- `icon` is either a built-in name (G4) or a path under `_env/` on the same server. Remote icon URLs are not allowed.
- `pinned: true` puts the item at the top of the navbar dropdown. Groups and items keep the order they have in the file.
- **No secrets** in URLs, such as tokens in query strings. Anyone who can open the site can read this file.
- Validate the file before deploying it with `npx docusaurus-plugin-ai-agent validate-env ai-agent.services.json`.
