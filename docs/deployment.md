# Deployment

This page is for the team that hosts the built site (IIS, Apache or nginx). It covers the build output, the cache and security headers, the per-environment files, and the air-gapped setup. For day-to-day tasks (deploy, rollback, kill switch, FAQs) see [Operations](operations.md). To install the plugin in your docs site, see [Consuming the plugin](consuming.md).

The plugin ships no server. The site is static files. The browser talks to your LLM proxy directly, and only when AI is on.

## One build, every environment

The same `build/` folder is deployed to every environment, including air-gapped ones. Nothing that differs between environments is in the build. It lives in two JSON files on each web server, outside the deployed folder and outside source control:

| File                                   | What it holds                                                                          | Needed?                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `<baseUrl>_env/ai-agent.env.json`      | The LLM proxy endpoint, models, unlock URL, ITSM link templates, CI list, AI on or off | Only to turn AI on. Without it, AI is off.                   |
| `<baseUrl>_env/ai-agent.services.json` | The tools of this environment (vCenter servers, service manager, and so on)            | No. Without it, `/services` says no services are configured. |

The build fails if either file ends up in `build/` (for example, because someone put it in `static/`). `scripts/check-neutral-build.mjs` is a second check that CI runs on the example site: it rejects an `_env/` folder, `*env.json` files and endpoint-shaped strings (`localhost:<port>`, `127.0.0.1:<port>`, `mock-gpt`).

## Base URL and subpath

The site is built for one `baseUrl` (set in `docusaurus.config`), for example `/` or `/kb/`. Everything the plugin fetches is relative to it:

- the docs index: `<baseUrl>ai-agent/index.json`, plus hashed `manifest.<hash>.json` and `chunks.<hash>.json` files;
- the environment file: `<baseUrl>_env/ai-agent.env.json`;
- the services file: `<baseUrl>_env/ai-agent.services.json`.

The `envFile` and `servicesFile` options can move the two files. Each is a path relative to `baseUrl`, or an absolute path on the same server. A full URL on another host is not allowed.

The plugin's pages are ordinary Docusaurus routes, built as static HTML (`incident/index.html`, `worklog/index.html`, `about/index.html`, `services/index.html`, `chat/index.html`, `search/index.html`). A web server that serves `<dir>/index.html` for `<dir>` needs no rewrite rules for them.

> **Changing the `baseUrl` or the origin hides existing browser data.** The plugin keeps each user's records under keys that include the `baseUrl` (for example `ai-agent@/kb/:incident:<id>`), and browsers keep storage per origin. After a move, users do not see their earlier incidents, runs, chats or API key. Plan the move, and ask users to download open incidents first. Records can be imported on the new address with the import buttons on `/incident` and `/worklog`.

## Cache headers

| What                                                           | `Cache-Control`                       |
| -------------------------------------------------------------- | ------------------------------------- |
| HTML pages                                                     | `no-cache`                            |
| `ai-agent/index.json` (the pointer to the current index)       | `no-cache`                            |
| `_env/*` (both files)                                          | `no-cache`                            |
| `assets/**` (Docusaurus content-hashed files)                  | `public, max-age=31536000, immutable` |
| `ai-agent/manifest.<hash>.json`, `ai-agent/chunks.<hash>.json` | `public, max-age=31536000, immutable` |
| Everything else (images from `static/`, `sitemap.xml`)         | `no-cache`                            |

`scripts/serve-build.mjs` is the preview server that CI and the e2e suite use. It sends exactly these headers, so you can compare its responses with your server's.

Why it matters:

- A stale `index.json` keeps users on an old docs index.
- A cached environment file means a kill switch or an endpoint change does not take effect on the next page load.
- A hashed file never changes, so it can be cached for a year. On a server that cannot match the hashed `ai-agent` files separately (see IIS below), `no-cache` for them is safe. It only costs a revalidation.

Serve `.js`, `.css` and `.json` compressed (gzip or brotli) where your server can. Serve `.json` with `application/json`.

## Content-Security-Policy

Any script injected into the docs site could read users' API keys from `localStorage`. A strict CSP is the main defence. The policy below is tested: the whole e2e and accessibility suite runs with it enforced and fails on any violation.

Docusaurus puts a few inline scripts in every page (the colour-mode script and the "wrong baseUrl" banner). The policy allows them by SHA-256 hash. The hashes change with the Docusaurus version and your config, so **generate the header from your own build**, on every build.

`scripts/csp.mjs` is in the repository (it is not part of the npm package). Copy it from the release tag you use, or from a checkout, and run:

```sh
node scripts/csp.mjs <build-dir> [path/to/ai-agent.env.json]
```

It prints the header value. With the optional second argument, `connect-src` gets the origin of that file's `ai.endpoint`. Without it, `connect-src` is `'self'` only, and AI calls to the proxy are blocked.

The policy it prints has this shape (hashes and proxy origin are placeholders):

```text
default-src 'self'; script-src 'self' 'sha256-<hash>' 'sha256-<hash>'; style-src 'self';
style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:;
connect-src 'self' https://llm-proxy.corp.example; worker-src 'self'; frame-src 'self';
frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
```

Notes:

- `frame-ancestors` must stay `'self'`, not `'none'`. The incident page's Procedures tab frames this site's own pages.
- `style-src-attr 'unsafe-inline'` is for React `style` attributes only. Inline `<style>` elements are still blocked.
- The script only hashes scripts that the build contains. Scripts you add yourself (analytics, a chat widget) need their own entries, and their hosts need `script-src` and `connect-src` entries.
- Recompute the header after every Docusaurus upgrade, theme change or config change. If a hash is stale, the browser blocks the script, and the page looks broken or the dark-mode flash returns. The browser console shows a CSP violation that names the blocked script.
- The `connect-src` host must be the same as `ai.endpoint` in that server's environment file. If they differ, the browser blocks AI calls to the proxy. A static CSP also limits the damage if someone edits the environment file to point at another host (see the [threat model](security/threat-model.md)).
- The CSP in this repo's tests is sent on HTML responses only. Sending it on every response also works.

A typical pipeline step, run after the build and before the copy to the server:

```sh
node scripts/csp.mjs build /etc/ai-agent/ai-agent.env.json > csp.txt
```

Then put the value into the server config in the examples below (replace `<CSP>`).

## Server examples

These examples serve a site built with `baseUrl: '/kb/'`, with files in `/var/www/kb` (nginx and Apache) or `D:\sites\kb` (IIS), and the environment folder at `/etc/ai-agent` or `D:\ai-agent-config`. Change the paths to match your site. These snippets are starting points: check the headers on your server with the [smoke check](operations.md#smoke-check) and `curl -I`.

### IIS

Put this `web.config` in the site's root folder. It can also live in your docs site's `static/` folder, so that Docusaurus copies it into the build, but the CSP value then has to be filled in after the build. Never put the environment file in `static/`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <staticContent>
      <remove fileExtension=".json" />
      <mimeMap fileExtension=".json" mimeType="application/json" />
      <remove fileExtension=".woff2" />
      <mimeMap fileExtension=".woff2" mimeType="font/woff2" />
      <!-- Default for everything: always revalidate (HTML, index.json, static files). -->
      <clientCache cacheControlMode="DisableCache" />
    </staticContent>
    <httpProtocol>
      <customHeaders>
        <add name="X-Content-Type-Options" value="nosniff" />
        <add name="Content-Security-Policy" value="<CSP>" />
      </customHeaders>
    </httpProtocol>
  </system.webServer>

  <!-- Docusaurus content-hashed files never change. -->
  <location path="assets">
    <system.webServer>
      <staticContent>
        <clientCache cacheControlMode="UseMaxAge" cacheControlMaxAge="365.00:00:00" cacheControlCustom="public, immutable" />
      </staticContent>
    </system.webServer>
  </location>
</configuration>
```

Replace `<CSP>` with the output of `scripts/csp.mjs`. If the value contains `"`, write it as `&quot;`. The generated policy uses single quotes only.

IIS cannot match `ai-agent/manifest.<hash>.json` separately without the URL Rewrite module, so these files keep the default `no-cache` and are revalidated (a `304` is cheap). That is safe. If you have URL Rewrite, an outbound rule that sets `public, max-age=31536000, immutable` for `^/kb/ai-agent/(manifest|chunks)\.[0-9a-f]+\.json$` is an optional improvement.

The environment folder is a **virtual directory** named `_env` under the site, pointing outside the deployed folder:

```powershell
New-WebVirtualDirectory -Site "Default Web Site" -Application "kb" -Name "_env" -PhysicalPath "D:\ai-agent-config"
```

(Or use IIS Manager: right-click the site, **Add Virtual Directory**, alias `_env`.) Then put a `web.config` in `D:\ai-agent-config`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <staticContent>
      <remove fileExtension=".json" />
      <mimeMap fileExtension=".json" mimeType="application/json" />
      <clientCache cacheControlMode="DisableCache" />
    </staticContent>
  </system.webServer>
</configuration>
```

Give the web server's identity read access to the folder. Give write access only to the people who manage the environment (see the [threat model](security/threat-model.md)).

**Deploy a build to IIS:** copy in the order in [Deploying index updates](operations.md#deploying-index-updates), and do not use a mirroring option that deletes files (`robocopy /MIR`) on `ai-agent\`.

### Apache

Enable `mod_headers` and `mod_alias`. In the site's vhost:

```apache
# Environment files: outside the deployed folder, never cached.
Alias "/kb/_env/" "/etc/ai-agent/"
<Directory "/etc/ai-agent">
  Require all granted
  AddType application/json .json
  Header set Cache-Control "no-cache"
</Directory>

<Directory "/var/www/kb">
  Require all granted
  AddType application/json .json
  Header always set X-Content-Type-Options "nosniff"
  Header always set Content-Security-Policy "<CSP>"
  # Default: always revalidate (HTML, index.json, static files).
  Header set Cache-Control "no-cache"
</Directory>

# Content-hashed files never change. <LocationMatch> is applied after <Directory>, so this wins.
<LocationMatch "^/kb/assets/">
  Header set Cache-Control "public, max-age=31536000, immutable"
</LocationMatch>
<LocationMatch "^/kb/ai-agent/(manifest|chunks)\.[0-9a-f]+\.json$">
  Header set Cache-Control "public, max-age=31536000, immutable"
</LocationMatch>
```

Replace `<CSP>` with the output of `scripts/csp.mjs`. Enable `mod_deflate` for `text/html`, `text/css`, `application/javascript` and `application/json`. The `/etc/ai-agent` folder is read by the `Alias`, so it must be readable by the Apache user and writable only by the people who manage the environment.

### nginx

nginx drops `add_header` lines from the outer block when an inner block has its own. Keep the shared headers in one file and `include` it in every location.

`/etc/nginx/snippets/ai-agent-headers.conf`:

```nginx
add_header X-Content-Type-Options "nosniff" always;
add_header Content-Security-Policy "<CSP>" always;
```

Site config:

```nginx
# Hashed, immutable files.
location ^~ /kb/assets/ {
  root /var/www;
  include snippets/ai-agent-headers.conf;
  add_header Cache-Control "public, max-age=31536000, immutable" always;
}
location ~ ^/kb/ai-agent/(manifest|chunks)\.[0-9a-f]+\.json$ {
  root /var/www;
  include snippets/ai-agent-headers.conf;
  add_header Cache-Control "public, max-age=31536000, immutable" always;
}

# Environment files: outside the deployed folder, never cached.
location ^~ /kb/_env/ {
  alias /etc/ai-agent/;
  default_type application/json;
  include snippets/ai-agent-headers.conf;
  add_header Cache-Control "no-cache" always;
}

# Everything else (HTML, index.json, static files): always revalidate.
location /kb/ {
  root /var/www;
  try_files $uri $uri/index.html =404;
  include snippets/ai-agent-headers.conf;
  add_header Cache-Control "no-cache" always;
}
error_page 404 /kb/404.html;

gzip on;
gzip_types text/css application/javascript application/json image/svg+xml;
```

Replace `<CSP>` with the output of `scripts/csp.mjs`. Check that `types` includes `application/json` for `.json` (the default `mime.types` does).

## Atomic deploys and the index files

The docs index is a fixed-name pointer (`ai-agent/index.json`) plus content-hashed files. Tabs that are already open may still ask for the previous hashed files after you deploy, so the deploy must not delete them. The order is: hashed `ai-agent/` files first, everything else next, `ai-agent/index.json` last. Prune to the newest 3 sets now and then. The exact steps and the prune commands are in [Deploying index updates](operations.md#deploying-index-updates). Do not repeat them here.

For the rest of the site, the safest pattern on a single server is to copy the new build to a new folder and switch the site root (an IIS physical path, an Apache `DocumentRoot` or an nginx `root` or symlink). Carry the previous `ai-agent/manifest.*` and `ai-agent/chunks.*` files into the new folder first, so that old tabs still find them.

## Build with a full git clone

Each indexed doc records its last commit, so that the owner email, notes and after-action report can say which revision a reader saw. The plugin gets the commit from `git log`. **A shallow clone records no commit**: git reports the boundary commit for every file, so the plugin leaves the commit out and prints "commit not recorded: shallow clone" in the build summary.

In a CI build, check out the full history. For GitHub Actions:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
```

In other CI systems, turn off the shallow-clone option, or run `git fetch --unshallow`. The build also works without git, but then no commit is recorded.

## The environment file

The plugin fetches `<baseUrl>_env/ai-agent.env.json` once per page load, with `no-cache` and a 10-second timeout. An edit on the server takes effect on the next page load. No deploy is needed.

**Rules:**

- **No secrets.** Anyone who can open the site can read the file. API keys stay in each user's browser.
- If the file is missing, invalid or unreachable, or `ai.enabled` is `false`, or the plugin is older than `minPluginVersion`, then AI is off. Search, the work log and incident pages keep working. `/about` says why.
- A web server that answers a missing file with its HTML error or catch-all page counts as "missing", and `/about` hints at it. If AI stays off after you added the file, check that `_env` is mapped (see the server examples) and that the file is served as JSON.
- `ai.endpoint` must use `https`. `http` is allowed for `localhost` only. It must have no credentials, query or fragment.
- Unless `ai.enabled` is `false`, the `ai` section must have `ai.endpoint` and `ai.chatModel`. A file without an `ai` section turns AI off.
- If `ai.modelAllowlist` is set, it must contain `ai.chatModel`.
- `ai.message` shows a notice to every user, on every page, for example "LLM proxy maintenance until 14:00 UTC".
- `environment.label` is shown on `/about` and is stamped on exports, so a record says which environment it came from.
- `environment.airGapped` is for people. The code reads it but does not act on it. Turn AI off with `ai.enabled: false`.
- Unknown fields are ignored, so later versions can add fields.

**Shape.** Every field is optional except `schema`, apart from the AI requirements above:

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

Field notes:

| Field                                    | Notes                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment.name`                       | Letters, digits, `.`, `_` and `-`. At most 60 characters.                                                                                                                                                                                                                                                               |
| `ai.apiKeyCheckPath`                     | The authenticated `GET` (a path such as `/models`) that checks a key. Use `/key` for OpenRouter, whose `/models` is public.                                                                                                                                                                                             |
| `ai.apiKeyHelpUrl`, `ai.apiKeyUnlockUrl` | A site path (`/…`) or an `http(s)` URL. The unlock URL is linked from the "key locked" banner.                                                                                                                                                                                                                          |
| `links.*`                                | URL templates with `{id}` (and `{title}`, `{body}` for `docIssue`). `docIssue` may also be a `mailto:` URL. The file is validated and the values are passed to the client, but no screen uses them in this release (planned). "Report a problem" takes its target from the `feedback` build option, not from this file. |
| `cmdb.items`, `cmdb.url`                 | A CI list, inline or as a path on this server. Validated and passed to the client, but no screen uses it yet (planned).                                                                                                                                                                                                 |
| `minPluginVersion`                       | `x.y.z`. AI stays off on a plugin older than this.                                                                                                                                                                                                                                                                      |

The schema ships in the package as `schemas/ai-agent.env.v1.json`. Examples are in `schemas/examples/`: `ai-agent.env.json` (AI on) and `ai-agent.env.air-gapped.json` (AI off).

### Where the file goes

Map `<baseUrl>_env/` to a folder **outside** the deployed site, so that a deploy never overwrites it and a mirror with delete never removes it.

- **IIS:** a virtual directory `_env` pointing at, for example, `D:\ai-agent-config\`, with the `web.config` shown above.
- **Apache:** `Alias "/kb/_env/" "/etc/ai-agent/"` with the `<Directory>` block shown above.
- **nginx:** `location ^~ /kb/_env/ { alias /etc/ai-agent/; … }` as shown above.

Restrict write access to that folder to the people who manage the environment. See the [threat model](security/threat-model.md) for why.

### Validate before you deploy

```sh
npx docusaurus-plugin-ai-agent validate-env ai-agent.env.json ai-agent.services.json
```

The command checks both kinds of file (it reads the `schema` field), prints a summary for each, and exits 1 on any problem. It also warns about field names that look like secrets (`apiKey`, `token`, `password`, and similar), because the file is public.

Run it from a folder where the plugin is installed. On a host without the site, unpack the release `.tgz` and run the CLI directly (Node.js 26 or later; the CLI needs no other packages):

```sh
tar -xzf docusaurus-plugin-ai-agent-X.Y.Z.tgz
node package/lib/cli.js validate-env /etc/ai-agent/ai-agent.env.json
```

The [smoke check](operations.md#smoke-check) runs the same validation against the live file.

## Services file

The services file lists the tools of one environment: vCenter servers, the service manager, monitoring and backup consoles. It sits next to the environment file at `<baseUrl>_env/ai-agent.services.json` (the `servicesFile` option) and is served with the same `no-cache` rule. It works with AI on or off, including in air-gapped sites.

It feeds:

- the **Environment tools** icon in the navbar (a menu of pinned tools, then each group, shown when there is at least one tool; it is hidden below 997 px, where the mobile menu links to the page instead);
- the `/services` page (the `services.routePath` option): cards by group with a text and tag filter. `/services?q=vcenter` pre-fills the filter.

When the file is missing or empty, the icon is hidden and `/services` says "No services are configured for this environment" and links here.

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
    }
  ]
}
```

**Rules:**

- Required: `schema`, `groups[].name`, `items[].id`, `items[].name` and `items[].url`. Everything else is optional. Unknown fields are ignored.
- `id` is unique and stable.
- `url` must be `http` or `https`, with no credentials in it and no secret-looking query parameter (for example a token). Links open in a new tab.
- `icon` is a built-in name (`server`, `cluster`, `storage`, `network`, `database`, `ticket`, `monitor`, `chart`, `terminal`, `shield`, `backup`, `book`, `mail`, `link`) or an image under `_env/` on the same server, such as `_env/icons/vcenter.svg` (`svg`, `png`, `webp`, `jpg`, `jpeg` or `gif`, lower case, no `..`, no `%`). Remote icon URLs are rejected. An unknown or missing icon shows the `link` icon. Images under `_env/` need `img-src 'self'`, which the CSP above has.
- `pinned: true` puts the item at the top of the navbar menu. Order in the file is order on screen.
- **No secrets.** Anyone who can open the site can read the file.
- A bad item is skipped and listed on `/about` under "Environment services". The rest still show. A wrong `schema`, or `groups` that is not a list, makes the whole file invalid. `validate-env` reports any skipped item as a failure, so fix those before you deploy.
- The services file is not part of the smoke check in this release. Open `/services` and `/about` to check it.

The schema ships as `schemas/ai-agent.services.v1.json`, with an example in `schemas/examples/ai-agent.services.example.json`.

## Air-gapped setup

An air-gapped site needs no proxy and no internet access at run time. The plugin's own requests go to the site itself and, when AI is on, to the proxy. Your docs site's theme and any scripts you add are your responsibility.

1. Deploy the same build as everywhere else.
2. Provide an environment file with AI off, or no environment file at all. The shipped example is `schemas/examples/ai-agent.env.air-gapped.json`:

   ```json
   {
     "schema": "ai-agent.env/v1",
     "environment": { "name": "enclave-1", "label": "Enclave 1 (air-gapped)", "airGapped": true },
     "ai": { "enabled": false }
   }
   ```

   With no file, `/about` shows that the file is missing. A file with `ai.enabled: false` gives a clearer answer, and also names the environment in exports.

3. Search, the work log, incident mode, the after-action report, the Environment tools menu and "Report a problem" all work with AI off. `/chat` and `/about` show that AI is off.
4. Use a CSP without a proxy host: `node scripts/csp.mjs build` (no second argument). `connect-src` is then `'self'`.
5. Run the smoke check with `--air-gapped` (sh) or `-AirGapped` (PowerShell) to skip the proxy checks. They are also skipped when `ai.enabled` is `false`.
6. Install the plugin in the docs site from the release `.tgz` or an internal registry mirror (see [Consuming the plugin](consuming.md)). The build needs no internet access once `node_modules` is in place.

## Checklist for a new environment

1. Build with a full git clone (`fetch-depth: 0`), the same artifact as for every other environment.
2. Create the environment folder outside the site, map `<baseUrl>_env/` to it, and set `no-cache` and the JSON MIME type on it.
3. Write `ai-agent.env.json` (and `ai-agent.services.json` if you want it). Validate both with `validate-env`.
4. Generate the CSP from the build and the environment file. Add it to the server config.
5. Copy the build in the order in [Deploying index updates](operations.md#deploying-index-updates).
6. Run the [smoke check](operations.md#smoke-check). Open `/about` and check the environment label, the AI status and the diagnostics.
7. Get the proxy team's answers to the [questions in Operations](operations.md#information-the-proxy-team-needs) before you turn AI on for users.
