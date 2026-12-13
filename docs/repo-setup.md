# GitHub repository setup

The workflows in `.github/` need some repository settings. These commands change your GitHub settings, so review them and run them yourself. Replace `OWNER`.

```bash
gh repo create OWNER/docusaurus-plugin-ai-agent --private --source . --push

# Secret scanning + push protection (free for public repos; private repos need GitHub Advanced Security / Secret Protection)
gh api -X PATCH repos/OWNER/docusaurus-plugin-ai-agent \
  -F security_and_analysis[secret_scanning][status]=enabled \
  -F security_and_analysis[secret_scanning_push_protection][status]=enabled

# Dependabot alerts + automated security fixes
gh api -X PUT repos/OWNER/docusaurus-plugin-ai-agent/vulnerability-alerts
gh api -X PUT repos/OWNER/docusaurus-plugin-ai-agent/automated-security-fixes

# Branch ruleset for main: PRs only, required checks, linear history, no force-push
gh api -X POST repos/OWNER/docusaurus-plugin-ai-agent/rulesets --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 1,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": true,
        "require_last_push_approval": true,
        "required_review_thread_resolution": true } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          { "context": "CI OK" },
          { "context": "Security OK" },
          { "context": "Conventional PR title" },
          { "context": "Analyze (javascript-typescript)" }
        ] } }
  ]
}
JSON
```

Other settings:

- **Code scanning**: CodeQL and OSV upload SARIF results. On private repos this needs GitHub Advanced Security / Code Security.
- **npm trusted publishing**: on npmjs.com, open the package settings and add a trusted publisher. Set the repository to `OWNER/docusaurus-plugin-ai-agent`, the workflow to `release.yml`, and the environment to `npm-publish`. With that in place, no `NPM_TOKEN` secret is needed.
- **Environment `npm-publish`**: add required reviewers so every publish needs a manual approval.
- **Actions settings**: set the default `GITHUB_TOKEN` to read-only and allow GitHub Actions to create pull requests, which release-please needs.
- Replace `@OWNER` in `.github/CODEOWNERS` and the repository URL in `packages/docusaurus-plugin-ai-agent/package.json`.
