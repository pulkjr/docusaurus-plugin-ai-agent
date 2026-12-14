# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately via **GitHub → Security → Report a vulnerability** (private advisory). Do not open public issues for security problems. We aim to acknowledge reports within 3 business days.

## Threat model (summary)

- **Static site, no server.** The plugin ships no backend. The build is environment-neutral and carries no LLM endpoint. The endpoint is in a deploy-side file (`_env/ai-agent.env.json`) that the web host controls, and the CSP `connect-src` must allow it. See [the threat model](docs/security/threat-model.md).
- **User API keys live in the browser.** Keys are stored in `localStorage` for the site's origin and sent only to the configured endpoint as a `Bearer` token. Any XSS on the docs site could read the key, so:
  - Serve the site with a strict **Content-Security-Policy**. The whole e2e suite runs with this policy enforced and fails on any violation:

    ```
    default-src 'self'; script-src 'self' 'sha256-<inline script hashes>'; style-src 'self';
    style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:;
    connect-src 'self' https://your-llm-proxy.example.com; worker-src 'self'; frame-src 'self';
    frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
    ```

    Print it for your build with `node scripts/csp.mjs <build dir> <path to ai-agent.env.json>`. That command hashes Docusaurus's inline scripts (the colour-mode script, and the baseUrl banner) and takes `connect-src` from the environment file's `ai.endpoint`. Recompute it after each Docusaurus upgrade or theme change. `frame-ancestors` must stay `'self'`, not `'none'`, because the incident Procedures tab frames this site's own pages. `style-src-attr 'unsafe-inline'` is for React `style` attributes only; inline `<style>` elements are not allowed.

  - Prefer short-lived / lockable keys on the proxy side (the plugin supports "key locked" responses without discarding the key).
- **Chat history is stored in the browser.** Chats (questions, answers, the page each chat was working on) are kept in `localStorage` by default so users can switch away and come back, pruned after `chatHistory.retentionDays` (14) and capped at `chatHistory.maxChats` (20). On shared machines or jump boxes, set `chatHistory: { storage: 'session' }` to keep chats only for the browser tab. Users can delete any chat from the `/chat` page.
- **The work log is stored in the browser.** Procedure runs (the name you give them, the steps ticked and when) are kept in `localStorage`, pruned after `worklog.retentionDays` (60). The run name is included in the agent's context on that procedure. Set `worklog: { enabled: false }` to turn it off.
- **LLM output is untrusted.** It is rendered with `react-markdown` without raw HTML, remote images are not loaded, and external links open with `rel="noopener noreferrer nofollow"`.
- **Skills are build-time only.** Skill files are validated at build (allowed tools, known placeholders). Placeholders are plain string substitution, never code execution. Protect `ai-skills/` with CODEOWNERS review.
- **Tool calls run locally** against the static docs index (`search_docs`, `get_doc`, `get_procedure`); the model cannot reach other URLs or execute code.

## Supply chain

CI enforces: gitleaks secret scanning, CodeQL, dependency review (high+ CVEs and copyleft licences block PRs), `npm audit` + OSV-Scanner, `npm audit signatures`, actionlint + zizmor for workflows, SHA-pinned actions, harden-runner, OpenSSF Scorecard, npm provenance + build attestations + CycloneDX SBOM on release.
