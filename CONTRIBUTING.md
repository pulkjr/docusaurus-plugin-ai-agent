# Contributing

1. `npm ci`. Node ≥ 22 is required; see `.nvmrc`.
2. Make changes, then run `npm run format && npm run lint && npm run typecheck && npm test`.
3. If you changed UI behaviour, run `npm run build && npm run test:e2e && npm run test:a11y`. The e2e suite serves the build on its own port (3210), so a dev server on :3000 can keep running.
   If you changed packaging, dependencies or browser code, also run `npm run test:consumer -- --docusaurus ^3`.
4. Open a PR with a [Conventional Commits](https://www.conventionalcommits.org/) title, e.g. `feat: add section filter to search page`. The squash-merge title drives versioning.

Never commit API keys, internal hostnames or real endpoints. gitleaks runs in CI and, if it is installed, in the pre-commit hook.
