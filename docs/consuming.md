# Consuming the plugin

This page is for the team that owns your Docusaurus docs site and installs the plugin in it. For the options, see the [plugin README](../packages/docusaurus-plugin-ai-agent/README.md). For the web server side, see [Deployment](deployment.md).

## Supported versions

| Part       | Supported                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------ |
| Docusaurus | 3.5 or later in the 3.x line (`@docusaurus/core` `^3.5.0`)                                 |
| React      | 18 or 19                                                                                   |
| Node.js    | 26 or later (`engines.node` is `>=26`). Docusaurus itself has its own, lower, requirement. |

CI installs the packed plugin into a fresh Docusaurus **3.5.2** site (with webpack pinned, see below) and into the latest 3.x, builds both, and runs a smoke e2e against each. Those are the two versions that are tested. Versions in between are expected to work but are not tested.

### Peer dependencies

The plugin declares these peers:

| Peer                        | Range                  | Notes                                                                                  |
| --------------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `@docusaurus/core`          | `^3.5.0`               | Required.                                                                              |
| `@docusaurus/theme-common`  | `^3.5.0`               | **Required.** The mobile menu imports a hook from `@docusaurus/theme-common/internal`. |
| `@docusaurus/theme-classic` | `^3.5.0`               | Optional. A site that uses `preset-classic` already has it.                            |
| `react`, `react-dom`        | `^18.0.0 \|\| ^19.0.0` | Required.                                                                              |

With **npm** and **Yarn classic** the peers are found in the hoisted `node_modules`. With **pnpm** or **Yarn Plug'n'Play**, a package can only use what it declares, and a peer must be a dependency of **your site**. Add `@docusaurus/theme-common` to your site's own `package.json`, at the same version as `@docusaurus/core`, or the build will not resolve it. Do the same for `@docusaurus/theme-classic` if you do not use `preset-classic`.

## Fresh installs of Docusaurus older than 3.10 need an older webpack

Today's webpack (5.113 at the time of writing) does not work with a **fresh install** of Docusaurus 3.5 to 3.9. This is a problem in those Docusaurus versions, not in this plugin:

- Docusaurus 3.5 imports a webpack file that no longer exists.
- Docusaurus 3.6 to 3.9 fail webpack's `ProgressPlugin` schema check.

A site that already has a lockfile keeps the webpack version in it and is not affected. A new install, or an install that updates the lockfile, is. Docusaurus 3.10 and later are not affected.

If you must start from a fresh Docusaurus older than 3.10, pin webpack with an npm `overrides` entry in your site's `package.json`:

```json
{
  "overrides": {
    "webpack": "5.94.0"
  }
}
```

`5.94.0` is the version CI uses with Docusaurus 3.5.2 (the webpack of that release's time). For 3.6 to 3.9, pin a webpack from the same time as that Docusaurus release. This is not tested by this project. Check with a build. The simplest fix is to use Docusaurus 3.10 or later.

## Install

Pick one source. Pin the exact version in all cases.

### From the release `.tgz` (air-gapped sites and internal mirrors)

Every GitHub release carries three files:

| File                                   | What it is                                                     |
| -------------------------------------- | -------------------------------------------------------------- |
| `docusaurus-plugin-ai-agent-X.Y.Z.tgz` | The package, exactly as `npm pack` makes it.                   |
| `SHA256SUMS`                           | SHA-256 checksums of the `.tgz` and the SBOM.                  |
| `sbom.cdx.json`                        | A CycloneDX software bill of materials (runtime dependencies). |

The `.tgz` also has a build-provenance attestation from GitHub.

**Download and verify (Linux, macOS, WSL):**

```sh
VERSION=0.1.0
BASE=https://github.com/pulkjr/docusaurus-plugin-ai-agent/releases/download/v$VERSION
curl -fLO "$BASE/docusaurus-plugin-ai-agent-$VERSION.tgz"
curl -fLO "$BASE/SHA256SUMS"
grep "docusaurus-plugin-ai-agent-$VERSION.tgz" SHA256SUMS | sha256sum -c -
```

The last command must print `docusaurus-plugin-ai-agent-0.1.0.tgz: OK`. On macOS use `shasum -a 256 -c -` in place of `sha256sum -c -`.

**Download and verify (PowerShell):**

```powershell
$Version = '0.1.0'
$Base = "https://github.com/pulkjr/docusaurus-plugin-ai-agent/releases/download/v$Version"
$File = "docusaurus-plugin-ai-agent-$Version.tgz"
Invoke-WebRequest "$Base/$File" -OutFile $File
Invoke-WebRequest "$Base/SHA256SUMS" -OutFile SHA256SUMS

$expected = ((Select-String -Path SHA256SUMS -Pattern ([regex]::Escape($File))).Line -split '\s+')[0]
$actual = (Get-FileHash $File -Algorithm SHA256).Hash
if ($actual -ieq $expected) { "OK  $File" } else { throw "SHA-256 mismatch for $File" }
```

If you can reach GitHub, also verify the build attestation (needs the GitHub CLI):

```sh
gh attestation verify docusaurus-plugin-ai-agent-0.1.0.tgz --repo pulkjr/docusaurus-plugin-ai-agent
```

**Install:** keep the verified file somewhere your build can read, for example a `vendor/` folder in your docs repository or an internal artifact store. Then:

```sh
npm install --save-exact ./vendor/docusaurus-plugin-ai-agent-0.1.0.tgz
```

`package.json` then points at the file (`file:vendor/…`), and `package-lock.json` records an integrity hash for it. Commit both, and the `.tgz` if it lives in the repository. Check the checksum again when you copy the file to another place.

### From an internal registry

Download and verify the `.tgz` as above. Then publish that same file to your registry, so that your builds install it like any package:

```sh
npm publish ./docusaurus-plugin-ai-agent-0.1.0.tgz --registry https://registry.corp.example/npm/ --provenance=false
```

The package's `publishConfig` asks for npm provenance, which only works from supported CI systems, so turn it off when you publish by hand to an internal registry. Then install it by name:

```sh
npm install --save-exact docusaurus-plugin-ai-agent@0.1.0
```

Whether the package is also published to the public npm registry is not decided. Until it is, do not assume `npm install docusaurus-plugin-ai-agent` works from the public registry.

## `.npmrc` for a proxy

Put the registry and proxy settings in the project `.npmrc` (or the user or CI `.npmrc`). Never commit a token. Read it from an environment variable.

```ini
registry=https://registry.corp.example/npm/
proxy=http://proxy.corp.example:8080
https-proxy=http://proxy.corp.example:8080
noproxy=localhost,127.0.0.1,.corp.example
cafile=/etc/ssl/certs/corp-ca.pem
strict-ssl=true
//registry.corp.example/npm/:_authToken=${NPM_TOKEN}
save-exact=true
```

- `cafile` points at your organisation's certificate authority, for proxies that inspect TLS. Do not turn off `strict-ssl`.
- `save-exact=true` makes `npm install` write exact versions instead of `^` ranges.
- For Yarn or pnpm, use their own settings (`.yarnrc.yml`, `.npmrc` for pnpm) with the same values.

## Configure the plugin

Add it to `docusaurus.config`:

```ts
plugins: [
  [
    'docusaurus-plugin-ai-agent',
    {
      docsOwner: 'runbooks@corp.example',
      apiKeyHelpUrl: '/docs/ai-agent/api-key',
      // The LLM endpoint is NOT set here. It comes from the environment file on each server.
    },
  ],
],
themeConfig: {
  navbar: {
    items: [
      { type: 'search', position: 'left' },
      { type: 'custom-aiAgent', position: 'right' },
    ],
  },
},
```

Points that matter for a production site:

- **Do not set `endpoint`, `chatModel`, `modelAllowlist` or `apiKeyUnlockUrl` for a production build.** They are for the dev server only. A production build ignores them and warns, because plugin options are visible in the site bundle. Set them in the environment file on each server instead (see [Deployment](deployment.md#the-environment-file)).
- **Do not put the environment or services file in `static/`.** The build fails if either ends up in `build/`.
- Turn on `showLastUpdateTime` and `editUrl` in your docs plugin, so that each doc records when it changed and where to edit it.
- Build in CI with a **full git clone** (`fetch-depth: 0`). A shallow clone records no commit. See [Build with a full git clone](deployment.md#build-with-a-full-git-clone).
- Set `docsOwner`, so that every doc has an owner for the "email the owner" and "Report a problem" actions.

## Pin exactly, and keep the lockfile

- Install with `--save-exact`, or set `save-exact=true`. Your `package.json` should say `"docusaurus-plugin-ai-agent": "0.1.0"`, not `"^0.1.0"`.
- Commit the lockfile. Install in CI with `npm ci`.
- Pin `@docusaurus/core` and the other `@docusaurus/*` packages to one version.

Before 1.0.0, a minor version can change behaviour (see the policy below). An exact pin means that no upgrade happens until you choose it.

## Upgrade and roll back

**Upgrade**

1. Read the release notes and `CHANGELOG.md` for every version between yours and the target. Look for anything marked as breaking.
2. Download and verify the new `.tgz` (or publish it to your registry).
3. Install it with `--save-exact` on a branch.
4. Recompute your CSP from the new build (see [Content-Security-Policy](deployment.md#content-security-policy)) and validate your environment files with the new `validate-env`.
5. Build with a full git clone. Read the `[ai-agent]` build summary.
6. Deploy to a test environment first. Run the [smoke check](operations.md#smoke-check). Open `/about` and check the plugin version, the AI status and the diagnostics.
7. Deploy to production in the same way.

Copy `scripts/csp.mjs`, `scripts/smoke.sh` and `scripts/smoke.ps1` from the **same release tag** as the plugin. They are in the repository and not in the package.

**Roll back**

1. Reinstall the previous version (`npm install --save-exact ./vendor/docusaurus-plugin-ai-agent-<previous>.tgz`) and rebuild, or redeploy the previous build artifact if you still have it. Keep the previous `.tgz` and build for at least one release.
2. Redeploy as in [Rollback](operations.md#rollback). The environment files do not change.
3. Browser data is safe to roll back across versions. Stored records have a schema version `v`. Schemas only gain fields. A record written by a newer version still loads in an older one, and saving it keeps its `v` and the fields the older version does not know. Do not rely on features of the newer version while rolled back.

## Breaking-change policy

> Draft: pending owner approval.

The plugin is at 0.x. Until 1.0.0, a **minor** version (0.**x**.0) may contain breaking changes, and a **patch** version (0.1.**x**) will not. Breaking changes are flagged in the release notes and `CHANGELOG.md`. After 1.0.0, breaking changes need a major version. A breaking change is one that needs you to change your site, your server files or your users' behaviour.

These are all **public API**, and a change to any of them can be a breaking change:

| Public API            | What counts                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Plugin options**    | The names, types, defaults and meaning of options in the [README table](../packages/docusaurus-plugin-ai-agent/README.md#options). Removing an option, renaming it or changing a default is breaking. A deprecated option is accepted and ignored for at least one minor version (for example `incident.retentionDays`).                               |
| **Swizzle targets**   | The theme components that the README lists as swizzle-able: `SearchBar`, `AiAgentSearchPage`, `AiAgentChatPage`, `AiAgentIncidentPage` (and `AiAgentIncidentPage/Team`), `AiAgentWorklogPage`, `NavbarItem/ComponentTypes`, `Root`, and `AiAgent/*`. Their file names and props are public. A swizzled copy is your code: re-check it on each upgrade. |
| **Browser storage**   | Key names and the shape of stored records (chats, runs, incidents). Schemas only gain fields. A change that cannot load older records, or that drops fields, is breaking. Key names are scoped by `baseUrl`.                                                                                                                                           |
| **File formats**      | `ai-agent.env/v1` and `ai-agent.services/v1` (server files), and the exports `ai-agent.incident/v1`, `ai-agent.worklog/v1`, `ai-agent.worklog.ado/v1` and `ai-agent.backup/v1`. Within `v1`, fields are only added. A field is never renamed or removed. A breaking format change is a new `v2`.                                                       |
| **The CLI**           | `docusaurus-plugin-ai-agent validate-env`: its arguments and exit codes (0 pass, 1 problem, 2 usage).                                                                                                                                                                                                                                                  |
| **Front matter keys** | The keys the indexer reads (`type`, `owner` or your `procedure.ownerKey`, `lastReviewed`, `reviewCadence`).                                                                                                                                                                                                                                            |
| **Supported ranges**  | The Docusaurus, React and Node.js versions above. Raising a floor is breaking.                                                                                                                                                                                                                                                                         |

Not public API: the internal file layout under `lib/`, CSS class names, and anything not listed above. The `--ai-agent-*` CSS variables described in the README are intended for you to override. Treat a change to them as notable.

Changes made before 0.1.0 (for example, the `onboarding` default moved from `'first-visit'` to `'on-demand'`) are in the README and are not in a changelog.
