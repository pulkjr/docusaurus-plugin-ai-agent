# GitHub repository setup

The repository is public at `github.com/pulkjr/docusaurus-plugin-ai-agent`. The workflows in `.github/` need some repository settings. These commands change your GitHub settings, so review them and run them yourself.

```bash
# Secret scanning + push protection (free for public repos; private repos need GitHub Advanced Security / Secret Protection)
gh api -X PATCH repos/pulkjr/docusaurus-plugin-ai-agent \
  -F security_and_analysis[secret_scanning][status]=enabled \
  -F security_and_analysis[secret_scanning_push_protection][status]=enabled

# Dependabot alerts + automated security fixes
gh api -X PUT repos/pulkjr/docusaurus-plugin-ai-agent/vulnerability-alerts
gh api -X PUT repos/pulkjr/docusaurus-plugin-ai-agent/automated-security-fixes

# Branch ruleset for main: PRs only, required checks, linear history, no force-push
gh api -X POST repos/pulkjr/docusaurus-plugin-ai-agent/rulesets --input - <<'JSON'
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

- **Code scanning**: CodeQL and OSV upload SARIF results (free on public repos).
- **Actions settings**: set the default `GITHUB_TOKEN` to read-only and allow GitHub Actions to create pull requests, which release-please needs.
- **`RELEASE_PLEASE_TOKEN`** (optional, recommended): pull requests opened with the default `GITHUB_TOKEN` do not trigger other workflows, so the release PR would get no CI checks and the ruleset would block it. Add a fine-grained token for this repository only, with _Contents_ and _Pull requests_ read/write, as the `RELEASE_PLEASE_TOKEN` secret. `release.yml` uses it when present.
- **Environment `npm-publish`**: add required reviewers, so every npm publish needs a manual approval.

## Releases (decision D1)

Public npm publishing is not decided. Every release is distributed as files on the GitHub release; npm is a separate, manual step.

1. Conventional Commit titles on squash merges drive [release-please](https://github.com/googleapis/release-please). It keeps a release PR open with the next version and the changelog.
2. Merging that PR tags `vX.Y.Z` and creates the GitHub release.
3. The `artifacts` job in `release.yml` waits for **CI OK** on the release commit. If CI failed or never finished (50 minutes), nothing is attached. Otherwise it attaches:
   - `docusaurus-plugin-ai-agent-X.Y.Z.tgz`: the package, exactly as `npm pack` makes it;
   - `sbom.cdx.json`: the CycloneDX SBOM (runtime dependencies);
   - `SHA256SUMS`: checksums of both;
   - a build-provenance attestation for the `.tgz` (GitHub attestations).

Consumers, including air-gapped sites and internal mirrors, verify a download with:

```bash
sha256sum -c SHA256SUMS
gh attestation verify docusaurus-plugin-ai-agent-X.Y.Z.tgz --repo pulkjr/docusaurus-plugin-ai-agent
npm install ./docusaurus-plugin-ai-agent-X.Y.Z.tgz
```

**Bootstrap.** `release-please-config.json` has `"release-as": "0.1.0"` so the first release PR proposes 0.1.0 (the manifest starts at `0.0.0`). Remove `release-as` in the first PR after v0.1.0 is cut, or every later release PR proposes 0.1.0 again. Per the release plan, v0.1.0 is cut only after the pilot: leave the release PR open until then.

### Publishing to npm (manual, off until decided)

Nothing publishes to npm automatically. When you decide to publish a release:

1. On npmjs.com, add a trusted publisher for the package: repository `pulkjr/docusaurus-plugin-ai-agent`, workflow `release.yml`, environment `npm-publish`. No `NPM_TOKEN` secret is needed.
2. In GitHub, run the **Release** workflow by hand, with **Use workflow from** set to the release tag (for example `v0.1.0`), and the npm dist-tag (default `latest`).
3. The `publish-npm` job waits for the `npm-publish` environment approval. It downloads the `.tgz` from the GitHub release, checks `SHA256SUMS` and the build attestation, and publishes that same file with npm ≥ 11.5 and `--provenance`. It never rebuilds.
