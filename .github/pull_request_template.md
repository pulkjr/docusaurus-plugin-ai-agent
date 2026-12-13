## Summary

<!-- What does this change and why? PR title must follow Conventional Commits (feat:, fix:, docs:, …). -->

## Checklist

- [ ] `npm run format:check && npm run lint && npm run typecheck && npm test` pass locally
- [ ] e2e updated/added if UI behaviour changed (`npm run build && npm run test:e2e`)
- [ ] No secrets, API keys or internal hostnames in code, tests or fixtures
- [ ] New dependencies justified (bundle size, maintenance, licence, CVEs)
- [ ] Skills changes: `npm run validate:skills` passes
