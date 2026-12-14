# docusaurus-plugin-ai-agent

A Docusaurus v3 plugin that adds a borderless navbar search, a full search page, and a static, browser-side AI agent for any OpenAI-compatible endpoint. Skills are defined at build time. See the [repository README](../../README.md) for the overview and the architecture.

## Navbar

```ts
navbar: {
  items: [
    { type: 'search', position: 'left' },          // provided by this plugin (theme/SearchBar)
    { type: 'custom-aiAgent', position: 'right' }, // agent icon + dropdown panel
  ],
}
```

## Environment file (one build, every environment)

A production build carries **no** LLM endpoint. Each web server provides a JSON file at
`<baseUrl>_env/ai-agent.env.json` (the `envFile` option), kept outside the deployed folder
(an IIS virtual directory or an Apache `Alias`) and served with `Cache-Control: no-cache`.
It sets the endpoint, model, unlock URL, ITSM link templates, the CI list and whether AI is
on at all. An edit takes effect on the next page load.

```json
{
  "schema": "ai-agent.env/v1",
  "environment": { "name": "prod-boston", "label": "PROD · Boston" },
  "ai": {
    "enabled": true,
    "endpoint": "https://llm-proxy.corp.example/v1",
    "chatModel": "gpt-4.1-mini",
    "message": null
  }
}
```

- If the file is missing or invalid, or has `"ai": { "enabled": false }`, AI is off. That is the
  kill switch and the air-gapped setting. Search, the work log and incidents keep working, and
  `/about` says why.
- `ai.endpoint` must be `https` (http only for localhost). Never put secrets in the file:
  anyone who can open the site can read it.
- `ai.message` shows a notice to every user, e.g. proxy maintenance.
- The full shape is in `schemas/ai-agent.env.v1.json`, with examples in `schemas/examples/`.
  Check a file before deploying it: `npx docusaurus-plugin-ai-agent validate-env ai-agent.env.json`.
- The build fails if the environment file ends up in `build/` (e.g. from `static/`).

### Services file

Each environment has its own vCenter servers, service manager and other tools. List them in a
second file next to the environment file, `<baseUrl>_env/ai-agent.services.json` (the
`servicesFile` option). It works with AI on or off.

- `schema`, `groups[].name`, `items[].id`, `items[].name` and `items[].url` are required.
  Unknown fields are ignored. Ids are unique. URLs are `http` or `https`, with no credentials
  and no secret in the query.
- `icon` is one of the built-in names (`server`, `cluster`, `storage`, `network`, `database`,
  `ticket`, `monitor`, `chart`, `terminal`, `shield`, `backup`, `book`, `mail`, `link`) or an
  image under `_env/` on the same server (`_env/icons/vcenter.svg`; svg, png, webp, jpg, jpeg or gif,
  lower case). Remote icon URLs are rejected. An unknown or missing icon shows `link`.
- A bad item is skipped and listed on `/about`; the rest still show. A wrong `schema` makes the
  whole file invalid.
- The shape is in `schemas/ai-agent.services.v1.json`, with an example in `schemas/examples/`.
  Check a file before deploying it: `npx docusaurus-plugin-ai-agent validate-env ai-agent.services.json`.
  The command checks both kinds of file (it reads the `schema` field) and exits 1 on any problem,
  including a skipped item.
- The build fails if the services file ends up in `build/`.

The `endpoint`, `chatModel`, `embeddingModel`, `modelAllowlist` and `apiKeyUnlockUrl` options
are for `docusaurus start` only: the dev server serves an environment file made from them. A
production build ignores them, and warns, because plugin options are visible in the site bundle.

## Options

| Option                           | Default                                                                                                  | Description                                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `envFile`                        | `'_env/ai-agent.env.json'`                                                                               | Where the environment file is fetched, relative to `baseUrl` or an absolute path on the same server.                                      |
| `servicesFile`                   | `'_env/ai-agent.services.json'`                                                                          | Where the services file is fetched, relative to `baseUrl` or an absolute path on the same server.                                         |
| `services.routePath`             | `'/services'`                                                                                            | Route of the environment tools page (cards by group, with a filter). Shows a notice when there is no services file.                       |
| `aboutRoute`                     | `'/about'`                                                                                               | Environment status page: AI on or off, and why.                                                                                           |
| `endpoint`                       | none                                                                                                     | **Dev server only.** OpenAI-compatible base URL (`…/v1`). Production reads the environment file.                                          |
| `chatModel`                      | required with `endpoint`                                                                                 | **Dev server only.** Default model id.                                                                                                    |
| `apiKeyHelpUrl`                  | none                                                                                                     | Your page explaining how to get and unlock a key. The onboarding modal links to it.                                                       |
| `docsOwner`                      | none                                                                                                     | Who owns docs that name no owner: an email or alias (or several, comma separated). See [Doc owners and reviews](#doc-owners-and-reviews). |
| `feedback`                       | off                                                                                                      | "Report a problem" on docs pages and "This answer was wrong" on agent replies. See [Reporting a problem](#reporting-a-problem).           |
| `apiKeyUnlockUrl`                | none                                                                                                     | **Dev server only.** Linked from the "key locked" banner.                                                                                 |
| `keyLockedMatcher`               | `{ statuses: [401, 403, 423], messagePattern: 'lock' }`                                                  | How to recognise a locked key: HTTP status plus a case-insensitive regex on the error body. A locked key is kept, never deleted.          |
| `onboarding`                     | `'on-demand'`                                                                                            | Show the key modal on the first AI use (`'on-demand'`), or on the first visit (`'first-visit'`).                                          |
| `modelAllowlist`                 | none                                                                                                     | **Dev server only.** Restrict the models offered by the `/chat` model picker.                                                             |
| `chatPageRoute`                  | `'/chat'`                                                                                                | Full-page chat route.                                                                                                                     |
| `systemPromptExtra`              | none                                                                                                     | Extra site-specific instructions, e.g. escalation policy.                                                                                 |
| `maxToolRounds`                  | `6`                                                                                                      | Tool-call rounds before the model must answer.                                                                                            |
| `pageContextChars`               | `6000`                                                                                                   | Characters of the current page sent as context.                                                                                           |
| `toolResultChars`                | `8000`                                                                                                   | Maximum characters per tool result.                                                                                                       |
| `apiKeyCheckPath`                | `'/models'`                                                                                              | Authenticated GET used to verify a key in the onboarding dialog. Use `/key` for OpenRouter, whose `/models` is public.                    |
| `chatHistory.storage`            | `'local'`                                                                                                | Where chats are saved: `'local'` survives closing the browser; `'session'` keeps them for the tab only (shared machines).                 |
| `chatHistory.maxChats`           | `20`                                                                                                     | Oldest chats beyond this are deleted.                                                                                                     |
| `chatHistory.retentionDays`      | `14`                                                                                                     | Chats untouched this long are deleted.                                                                                                    |
| `worklog.enabled`                | `true`                                                                                                   | Step tracker beside the agent icon (works without AI) and the work log page.                                                              |
| `worklog.route`                  | `'/worklog'`                                                                                             | Route of the work log page: ticked steps by day, with times, and a Resume button.                                                         |
| `worklog.retentionDays`          | `60`                                                                                                     | Runs untouched this long are deleted, except a run with a work item that changed after its day was last exported.                         |
| `incident.enabled`               | `true`                                                                                                   | Incident mode: `/incident` and `/note` commands, the navbar clock, the incident page and the after-action report (works without AI).      |
| `incident.route`                 | `'/incident'`                                                                                            | Route of the incident page (list, timeline, report). Add a navbar link to it, e.g. `{ to: '/incident', label: 'Incidents' }`.             |
| `incident.retentionDays`         | `365`                                                                                                    | Deprecated and ignored: incidents, open or closed, are never deleted automatically. Accepted so existing configs keep validating.         |
| `incident.logPageViews`          | `true`                                                                                                   | During an incident, log each docs page opened (once per page) to the timeline.                                                            |
| `incident.exportReminderMinutes` | `30`                                                                                                     | While a SEV1/SEV2 incident is open, ask for a downloaded copy of its JSON this often. `0` turns it off.                                   |
| `incident.aiDraft`               | `true`                                                                                                   | Offer **Draft with AI** for the after-action report narrative, using the chat model.                                                      |
| `incident.personas`              | `[]`                                                                                                     | Change, remove or add incident team members. See [Incident team](#incident-team).                                                         |
| `incident.milestones`            | `[]`                                                                                                     | Change, remove or add what the team owes during an incident (update cadence, deadlines). See [Milestones](#incident-milestones).          |
| `index.includeRoutes`            | `[]`                                                                                                     | Route prefixes to index. Empty means all.                                                                                                 |
| `index.excludeRoutes`            | `['/search','/chat','/worklog','/incident','/about','/services','**/tags','/blog/archive','/blog/page']` | Prefixes, or `**/segment` to match a path segment at any depth.                                                                           |
| `index.contentSelector`          | `'article'`                                                                                              | Main content selector in the built HTML.                                                                                                  |
| `index.chunkChars`               | `1500`                                                                                                   | Target chunk size.                                                                                                                        |
| `index.boost`                    | `[{ frontMatterKey: 'type', value: 'procedure', factor: 1.25 }]`                                         | Ranking multipliers by front matter.                                                                                                      |
| `procedure.frontMatterKey`       | `'type'`                                                                                                 | Front matter key that marks a procedure.                                                                                                  |
| `procedure.value`                | `'procedure'`                                                                                            | Value of that key.                                                                                                                        |
| `procedure.includePattern`       | `^\s*include::\[([^\]]*)\]\(([^)\s]+)\)\s*$`                                                             | Regex with two groups: (1) step title and (2) relative path.                                                                              |
| `search.placeholder`             | `'Search docs or ask the agent…'`                                                                        |                                                                                                                                           |
| `search.pageRoute`               | `'/search'`                                                                                              | Full search page route.                                                                                                                   |
| `search.hotkeys`                 | `true`                                                                                                   | <kbd>/</kbd> focuses the search.                                                                                                          |
| `search.navbarResults`           | `8`                                                                                                      | Results shown in the dropdown.                                                                                                            |
| `search.defaultAction`           | `'agent'`                                                                                                | What <kbd>Enter</kbd> does when a key is saved: ask the agent, or open the top result. Without a key it always opens the top result.      |
| `skills.dir`                     | `'ai-skills'`                                                                                            | Folder of skill files, relative to the site directory.                                                                                    |
| `skills.disableBuiltins`         | `false`                                                                                                  | `true`, or a list of built-in commands to drop.                                                                                           |
| `embeddings.*`                   | disabled                                                                                                 | Reserved for Phase 2 (hybrid vector retrieval).                                                                                           |

Search keys: <kbd>Enter</kbd> runs the highlighted option, <kbd>Ctrl/⌘ Enter</kbd> asks the agent, and <kbd>Shift Enter</kbd> opens all results.

## Doc owners and reviews

Each doc's owner is the first of: `owner` in its front matter (the key is `procedure.ownerKey`), the owner of the procedure it is a step of, then the site-wide `docsOwner`. The email to the process owner always has a recipient when `docsOwner` is set. Optional front matter:

```yaml
owner: runbooks@example.com
lastReviewed: 2026-09-01 # YYYY-MM-DD
reviewCadence: 90d # d = days, w = weeks, m = 30-day months, y = 365-day years
```

A review is overdue when `lastReviewed` plus `reviewCadence` is before the build date. After indexing, the build prints one info block listing docs that use the default owner, docs with no owner, overdue reviews, invalid values (ignored), and `include::` lines that did not resolve. None of these ever fails the build.

Each indexed doc also records its source file, last commit (short hash, from `git log`; left out when git is unavailable), last update time and edit link. Turn on `showLastUpdateTime` and `editUrl` in the docs plugin to fill the last-updated time and the edit link. The owner email, notes and after-action report show "rev a1b2c3d, updated 2026-12-01".

## Reporting a problem

Set `feedback` and every docs page gets a "Report a problem" button at the end of the article (no run or incident needed), and each agent reply gets "This answer was wrong". Readers pick the kind (wrong, outdated, missing, unclear), the section, say what is wrong and may paste the output they saw. The report carries the page, anchor link, kind, text, output (secrets masked first, then cut to 40 lines or 2,000 characters), reporter, the source file, the edit link and the revision. Nothing is sent by the site and nothing is stored: the report goes to the reader's mail app or opens in your tracker, and "Copy report" is always offered.

```js
feedback: { target: { kind: 'mailto' } },                 // the doc's owner (default); `to: 'docs@example.com'` fixes the address
feedback: { target: { kind: 'url', template: 'https://github.com/org/repo/issues/new?title={title}&body={body}' } },
feedback: { target: { kind: 'url', template: 'https://dev.azure.com/org/project/_workitems/create/Bug?[System.Title]={title}&[System.Description]={body}' } },
```

Placeholders in a `url` template are `{title}`, `{body}`, `{page}` (the page link) and `{kind}`; each is URL-encoded. The URL is kept under about 7,000 characters: a longer body is cut and the full report is copied to the clipboard. A `mailto` link is kept under 1,800 characters the same way. With a `mailto` target and no owner address for a doc, the reader is told and offered "Copy report" instead. The target is part of the build and the same in every environment.

## Work log export for Azure DevOps

Each run can carry an ADO **work item** ID. Type `12345`, `#12345` or `AB#12345`, or paste the work item link, beside "Working on" in the step tracker or on the work log page. **Export for ADO** on a day of `/worklog` downloads `worklog-ado-YYYY-MM-DD.json`. The plugin never calls ADO. Your own updater, running in your ADO browser session, applies the file.

```jsonc
{
  "schema": "ai-agent.worklog.ado/v1", // new fields may be added; existing ones won't be renamed
  "date": "2026-12-12", "timeZone": "America/New_York", "generatedAt": "…", "site": "https://docs…/",
  "workItems": [{
    "id": 12345,
    "closed": true,          // every run on this item is done, and the last one finished this day
    "hours": 1.75,           // run start/first tick to last tick, overlaps counted once, rounded up to 0.25
    "first": "…", "last": "…",
    "commentKey": "worklog:2026-12-12:12345", // also printed at the end of the comment
    "commentHtml": "<p><b>Work log 2026-12-12</b> …</p>",
    "commentMarkdown": "**Work log 2026-12-12** …",
    "runs": [{ "procedureTitle", "procedureUrl", "label", "started", "completed",
               "stepsDone", "stepsTotal", "nextStep", "steps": [{ "step", "title", "url", "at" }] }]
  }],
  "unassigned": [ /* runs with steps this day but no work item */ ]
}
```

One entry covers every run on that work item that day. A run that was only opened, with no steps ticked that day, is left out. Times are local ISO 8601 with the UTC offset.

Suggested updater, for each `workItems[]` entry:

1. `GET {org}/{project}/_apis/wit/workItems/{id}/comments?api-version=7.1-preview.4`. Skip the item if a comment already contains `commentKey`, so re-running the same file is harmless.
2. `POST` the same URL with `{ "text": commentHtml }`. HTML is the default comment format. Markdown needs the API's markdown format option.
3. Optionally `PATCH {org}/_apis/wit/workitems/{id}?api-version=7.1` with `application/json-patch+json`. Set `Microsoft.VSTS.Scheduling.CompletedWork` to its current value plus `hours`. When `closed`, set `System.State` to your process's closed state.

Run it from the ADO tab (console snippet or bookmarklet) with `fetch(url, { credentials: 'include' })`. It then uses your signed-in session through the web proxy, and needs no PAT.

## Incident mode

Incident mode keeps an outage's record while you work it and turns it into an after-action report (AAR) afterwards. Everything stays in the browser (`localStorage`). There is no server. Download the report to keep or share it.

- **Declare** with `/incident [title]` in the agent, with the **Declare incident** offer that follows `/triage`, or with the form on `/incident`. Only a title is required. The declarer becomes incident commander, and the clock starts at declaration (or at a backdated impact start).
- **Log** with the note box on the incident page, the one-line box in the agent panel, or `/note <text>`. A prefix sets the category: `d:` detection, `t:` triage, `m:` mitigation, `e:` escalation, `c:` comms, `r:` resolution (also `[comms]`, `mitigation:`). You can backdate a note with a UTC time and attach command output.
- **Escalations.** Log every hand-off with **Escalate** on the incident page or `/escalate [vendor|tier|team|mgmt] <who>` in the agent, for example `/escalate vendor VMware support`. Each one records who it went to, the vendor case or ticket number, the contact, the severity filed, the reason, and when it was escalated, engaged and released (with an outcome). Every change is written to the timeline under **Escalation**. The agent panel shows what you are still waiting on and for how long. `/triage` and `/status-update` take open escalations into account, and you cannot close an incident while an escalation is still open.
- **Logged automatically** while incident mode is on: declaration, severity and role changes, milestones (impact start, detected, declared, mitigated, resolved), docs pages opened, procedure steps ticked, and each question to the agent with its answer. The chat is trimmed and expires, but the incident keeps its own copy of each exchange.
- **Integrity.** Times are stored as epoch ms and shown in UTC. Every entry has an actor. Notes cannot be deleted: edits keep the earlier text, and **Mark wrong** strikes an entry and leaves it out of the report. System entries cannot be edited.
- **AI help.** The chat linked to the incident gets the incident's summary and timeline (newest first when cut), so answers build on what was already tried. The **Ask the team** tab on the incident page is the [incident team](#incident-team).
- **After-action report.** The report computes key times and TTD, TTA, TTC and TTR (from impact start), and lists escalations with references and the time each took to engage. **Draft with AI** writes only the narrative: executive summary, impact, root cause (5 whys), contributing factors, what went well, friction, suggested actions, and open questions. It uses only facts from the record and marks gaps as `TBD`. A person signs the narrative off, and any later edit clears the sign-off. The signer is expected to differ from whoever drafted or last edited the review; if the names match (or one is missing) they must give a logged reason of at least 10 characters. This compares the names people typed, not authenticated identity. A full-review close also needs the ITSM incident reference and whether a change was involved (with its reference when yes); these are free text and are never turned into links. Suggested actions can become tracked actions with owner, due date, priority and ADO work item. **Close incident** stays blocked until the incident is resolved, the impact is described, the review is signed off, and every action has an owner and a due date (or a reason is recorded why none is needed).
- **Output.** **Print / save as PDF** prints only the report, from any tab. **Download markdown** produces the same text, and **Download JSON** exports the whole record (`schema: "ai-agent.incident/v1"`, additive).

The incident list shows mean TTD, TTA, TTC and TTR across closed incidents.

### Incident milestones

Milestones are what the team owes while an incident is open: a status update every hour, an email to leadership every few hours, an escalation to management if it is not mitigated in time. The plugin works out what is due from the incident's own record. The model is never involved.

- **Navbar pill.** When a milestone is due soon, the incident pill pulses amber and shows a count; when it is overdue, it flashes red. With reduced motion turned on, it shows a solid outline instead. Click the pill to open a dropdown: what needs doing now, with **Mark done**, **Skip…** (needs a reason) and the rule's shortcut (for example **Draft it**, which opens `/status-update` in the incident chat), then what is up next. The dropdown links to the incident and to its Milestones tab.
- **Milestones tab** (`?id=…&tab=milestones`), between Timeline and Ask the team. It has four sections:
  - **Needs doing now**.
  - **Up next**: each rule's cadence at the current severity and what counts as done.
  - **How it went**: owed, on time, late, missed and skipped per rule.
  - **History**: every occurrence with its due and done times, who did it, and the result (On time, Late +12 min, Missed, Skipped: reason, Not needed). Click a done time to jump to its timeline entry.

  The timeline's side panel shows the next milestone too.

- **Also:** the agent panel's incident bar shows `Next: Status update in 12 min` or `Overdue: …` with **Mark done**. While anything is overdue, the tab title starts with `(!1)`. You can opt in to a desktop notification in the dropdown, and each milestone notifies once in each state. `/done <milestone> [note]` and `/skip <milestone> <reason>` work in the agent and in the team room, for example `/done status update posted to #ops` or `/skip lead VP is on the bridge`.
- **What counts as done:**
  - **Mark done**, or a matching note a person wrote: by category, by a regex on the text, or by an escalation of a given kind. Agent answers and the plugin's own entries never count, so a drafted update is not a sent one.
  - **Skip** records a reason.
  - Both are timeline entries: strike one to undo it.
- **Severity-aware.** Each rule can have a different period per severity, or `null` for not required. For sliding rules, raising the severity tightens the next due time and lowering it relaxes it; fixed rules keep their clock slots. The rules are copied onto the incident when it is declared, so a rebuild in the middle of an incident does not change what was owed. Open incidents declared before milestones existed get the site's rules when next opened. Their clock starts then: nothing before is counted as missed, and a deadline that has already passed is due soon after. Closed ones get none.
- **Report.** The AAR has a **Milestones** section with the adherence table and a list of late, missed and skipped occurrences with reasons. The AI draft gets the same computed facts. Missed milestones never block closing.

Built-in rules:

| id                  | Kind      | SEV1         | SEV2       | SEV3/SEV4 | Counts as done                                                            | Stops at  |
| ------------------- | --------- | ------------ | ---------- | --------- | ------------------------------------------------------------------------- | --------- |
| `status-update`     | recurring | every 30 min | every 1 h  | every 4 h | a Comms note                                                              | resolved  |
| `leadership-update` | recurring | every 2 h    | every 4 h  | —         | a management escalation, or a comms note mentioning leadership/executives | resolved  |
| `mgmt-escalation`   | once      | within 1 h   | within 2 h | —         | a management escalation                                                   | mitigated |

Change these by `id`. `enabled: false` removes a rule, and any other `id` adds one (`label` required). Fields:

- `label` and `description`.
- `kind`: `recurring` or `once`.
- `every`: the period, for `recurring` rules.
- `after`: the deadline for `once` rules, or the first due time for `recurring` ones.
- `mode`, for `recurring` rules:
  - `sliding` (default): the next one is due a period after the last one.
  - `fixed`: due in clock slots counted from the anchor.
- `anchor`: when the clock starts. One of `declared`, `impactStart` or `detected`.
- `until`: when the rule stops being owed. Either `mitigated` or `resolved`.
- `warnBefore`: how early "due soon" starts. Default `10m`, capped at half the period.
- `satisfiedBy`: `{ categories, escalationKinds, match }`. When both `categories` and `match` are set, a note must be in one of the categories _and_ match. `match: null` removes a built-in's match.
- `action`: `{ skill, href, label }`, the shortcut shown with the rule.

Durations are written like `30m`, `1h` or `1h30m`. A duration field takes either one value or one per severity.

```js
incident: {
  milestones: [
    { id: 'status-update', every: { SEV1: '15m', SEV2: '30m' }, action: { href: 'https://status.example.com/admin', label: 'Open status page' } },
    { id: 'leadership-update', description: 'Email ops-leadership@ with impact, ETA and next update.' },
    { id: 'mgmt-escalation', after: { SEV1: '45m' } },
    // Contractual: a customer update on the hour, every hour, for SEV1 and SEV2.
    { id: 'customer-update', label: 'Customer update', every: { SEV1: '1h', SEV2: '1h' }, mode: 'fixed', satisfiedBy: { match: 'customer (notice|update)' } },
  ],
},
```

### Incident team

The incident page has four tabs: **Timeline**, **Milestones**, **Ask the team** and **After-action report**, under one header with the clock, status and actions, so the page works as the commander's view of the incident. On **Ask the team**, the team members are on the left and the selected member's conversation is on the right (`?id=…&tab=team&p=sme` links straight to one). Answers keep streaming while you switch tabs, and the tab shows **answering** meanwhile. Every member sees the incident's summary, impact, escalations and timeline, so answers start from what is already known.

| Member                    | Ask them about                                                                                                                                                        | Docs tools |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **Incident coach**        | Process: whether and where to escalate and what to have ready, gaps in the timeline, whether the severity still fits, roles, update cadence, what is needed to close. | yes        |
| **Subject-matter expert** | The technology: likely causes ranked with the check for each, next checks, runbooks, what to collect for the vendor. Briefed for this incident (see below).           | yes        |
| **Comms lead**            | Status updates, a summary for leadership, customer notices, a handover note. Uses only facts in the record and writes `TBD` for the rest.                             | no         |

- **The specialist brief.** When the team tab is first opened, one small call asks the model which specialty this incident needs (from the title, affected services and timeline), and gives the SME a name, a focus and a short brief, for example "vSphere storage SME". The brief is stored on the incident. Edit it if the model picked the wrong specialty, or re-brief after the picture changes.
- **Kept in the record.** Each question and answer is logged to the timeline (coach under Note, SME under Triage, comms under Comms) and shows in the report as "Asked the Comms lead". Each member's conversation is read back from the timeline, so it survives reloads and is part of the export. Strike an entry to drop it from the conversation and the report.
- **Header shortcuts:** **Suggest next checks** asks the SME and **Draft status update** asks the comms lead, and both switch to the team tab. The agent panel's incident bar links to the team. `/note` and `/escalate` work in the team's message box too.
- **Customize** with `incident.personas`. An entry with a built-in id (`coach`, `sme`, `comms`) changes that member, `enabled: false` removes one, and any other id adds one (`name` and `prompt` required). Fields: `name`, `role`, `intro`, `prompt`, `tools` (`search_docs`, `get_doc`, `get_procedure`; `[]` for none) and `starters` (up to 6 suggested questions).

```js
incident: {
  personas: [
    // Point the coach at your own policy (it also searches the docs for it).
    { id: 'coach', starters: ['Does this meet the SEV1 criteria?', 'Who is the on-call manager?'] },
    { id: 'dba', name: 'DBA', role: 'SQL Server', prompt: 'You are the database administrator on this outage…' },
  ],
},
```

## Skills

Built-in skills: `/explain` (page), `/walk` and `/next` (procedure), `/triage <symptom>`, and `/status-update [audience]` (drafts a stakeholder update from the open incident). Add your own as markdown files:

```md
---
name: Rollback guidance
description: Find the rollback steps for this procedure.
command: rollback
context: procedure # page | procedure | none
tools: [get_procedure, get_doc] # subset of search_docs, get_doc, get_procedure
showAsQuickAction: true
args:
  - name: reason
    required: false
---

Roll back "{{procedure.title}}" from step {{procedure.currentStep}}/{{procedure.totalSteps}}. Reason: {{args.reason}}.
```

Placeholders: `page.title`, `page.url`, `page.section`, `procedure.title`, `procedure.url`, `procedure.currentStep`, `procedure.totalSteps`, `selection`, `input`, and `args.<name>`. The build fails on unknown tools, unknown placeholders, undeclared arguments, or duplicate commands. To validate without building, run `docusaurus ai-agent:validate`.

## Browser storage

Everything the plugin keeps (API key, chats, work-log runs, incidents, settings) is in the browser's `localStorage`, apart from these `sessionStorage` items: `lastError` (the last error, masked), `activeChat` (the chat open in this tab) and, when `chatHistory.storage` is `'session'`, the chats themselves. Nothing is sent to a server.

- **Per site.** Keys are prefixed with the site's `baseUrl`, e.g. `ai-agent@/ops/:run:<id>`, so two sites served from one origin never see each other's data. Keys from versions before this prefix are moved, once, to the first site that loads after the upgrade.
- **Versioned.** Each stored run, chat and incident has a schema version `v` (missing means 0). Schemas only gain fields. A record written by a newer version still loads, and saving it keeps its `v` and every field this version doesn't know.
- **Never silently deleted.** A record that can't be read is moved aside to `ai-agent@<baseUrl>:quarantine:…` with its original text, not deleted. Incidents, open or closed, are never deleted automatically. A run tied to a work item is kept past `worklog.retentionDays` until its day has been exported after its last change.

### Moving records to another browser

Records live in one browser. To hand an incident over, or to carry on in another browser, download it and import it there:

- **Incident:** on its report, choose **Download JSON** (`ai-agent.incident/v1`). On the other browser's incidents page, choose **Import incident JSON…**.
- **Work log:** on the work log page, choose **Download work log** (`ai-agent.worklog/v1`, every run), then **Import work log…** on the other browser. The per-day Azure DevOps file is a different format and is refused here.

Importing merges by id and never deletes anything:

- Timeline entries, actions, escalations, pinned pages and run notes are joined.
- A field that is empty on one side takes the other side's value.
- A field both sides set differently keeps this browser's value. For an incident, the imported value is logged on the timeline as a system entry.
- An entry edited in both browsers keeps the later edit, and every other version stays in its history.
- A done action, or a ticked step, stays done.
- Importing the same file again changes nothing. When two browsers import each other's exports, they end up with the same timeline.
- Un-striking an entry carries over (the strike history is merged). Clearing a field does not: the other side's value comes back on import.

## Swizzling

Theme components: `SearchBar`, `AiAgentSearchPage`, `AiAgentChatPage`, `AiAgentIncidentPage` (including `AiAgentIncidentPage/Team`), `AiAgentWorklogPage`, `NavbarItem/ComponentTypes`, `Root`, and `AiAgent/*`.
