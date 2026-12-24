# Changelog

## 0.1.0 (2026-12-24)


### Features

* **about:** add diagnostics with masked Copy diagnostics ([00bda20](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/00bda20f663845ccd1b17bc431cca3abf5b18b56))
* **agent:** add timeouts, retries and a question queue ([ee83156](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/ee8315698bfbd6959ee488b41ab241a9ea7feda0))
* **agent:** show top doc matches on outage; open key modal on first AI use ([f7e92ce](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/f7e92ce0b2199544098dc477fe5d83afe4c76982))
* doc revision and ownership in the index; environment services file ([eda37c9](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/eda37c9d7119f655cb80b4facac0e3b5012fd735))
* **email:** route the owner email per step with source, link and excerpt ([d76f41c](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/d76f41c613e462fdaa929b8e855c0f72ddb06a1a))
* **env:** read AI settings from a runtime environment file ([9c10659](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/9c106592bfca25e264c7376d4cf09cfaba31ac44))
* **feedback:** report a problem on any page; exact source for included steps ([8eff23d](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/8eff23d111957a293334269c834f5df0e8043c70))
* **help:** add /help, a ? shortcuts dialog and one note-controls toggle ([c1c3fce](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/c1c3fce9242bb6c4bfb62e13f2f7f8c0a255ba2d))
* **import:** merge incidents and work logs from another browser ([c91cbdb](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/c91cbdb9352df0733de020418fa7c38982c954e0))
* **incident:** add the optional fields for workstream D (S0) ([3c0d39c](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/3c0d39caf4858e3a131282d64e0c3c4bf7d53ce4))
* **incident:** audit field changes and show report times to the second (D3, D7) ([96d0324](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/96d032485b3bd0aefdb91c9acd9c4c017d2147cc))
* **incident:** handover bundle between incident commanders (D6) ([aa88276](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/aa88276b47ce38f6e70c18177c5ec35911f77b4d))
* **incident:** honest metrics and milestone integrity (D1, D2) ([3353d90](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/3353d9076f0fc4a5cd3cb7fb66cfcce3f64e8508))
* **incident:** keep every strike and restore on timeline entries ([5676c26](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/5676c26da7eedb0ddfc82ba816c16f70fe7c35ad))
* **incident:** keep records from eviction and remind to save SEV1/2 copies ([492af37](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/492af37295fa2f085ff137cbcf22e335a8c15e9e))
* **incident:** separate AAR sign-off and ITSM references (D4, D5) ([2181dd8](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/2181dd833dafc7d0edcfd7767840229d0af52111))
* **ops:** add post-deploy smoke check scripts ([bdf7aff](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/bdf7affc0948287eed02590cee637ac7dc741604))
* **search:** detect docs updates and survive mid-deploy index changes ([9d9d457](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/9d9d457b0fc5fe42decf319311a3976370d4b388))
* **security:** allow only safe link targets from users, the model and imports ([99c645c](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/99c645cf0246c25a24df37b384824908474ae680))
* **security:** mask secrets in everything that leaves the browser ([d7efbeb](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/d7efbebb91bf19f6d25c71fb3a2088386355c687))
* **services:** add the Environment tools menu and the /services page ([501837d](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/501837da8ab7b2a988a414a24b21c8518abb278f))
* **storage:** clear all AI data for this site, with a backup first ([a9c7e47](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/a9c7e47ba5006282a7f0161bf2d874d02098fa7e))
* **storage:** scope data per site, version records, quarantine unreadable ones ([ac9c50f](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/ac9c50fae035ea9e8f4c4d08eb58cd5bb482e9e5))
* **ui:** make the agent, incident and tracker usable on narrow screens ([750fcc6](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/750fcc66ad93ca00066ac304834f531385ce5a64))


### Bug Fixes

* address the E and G QA re-check ([a385631](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/a385631d55684bcacad62b6ea9626e5b3394e637))
* address workstream B QA findings ([00dfb25](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/00dfb254a5f9e6559ae845d7065d8d2f40794373))
* address workstream C QA findings ([fa9f530](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/fa9f530f2b5e078481d6c0ecd7c712f9fbe96cdf))
* address workstream E and G QA findings ([3e45254](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/3e452545bc80c79439db30182f6b6cf7de056e08))
* **client:** spread only arrays so browser code survives Babel loose mode ([23d4a7e](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/23d4a7ecad13eec9e31310a03022f83678eb2f1c))
* **deps:** require @docusaurus/theme-common; call the sidebar hook directly ([233e7b2](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/233e7b2dbcbbb96920166aac9dc2923c66766f23))
* **errors:** give each failure type its own message ([8d6da90](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/8d6da90d73851de3ddf270606b871de5bc64fd93))
* **incident:** address the workstream D QA review ([6dffc46](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/6dffc460a70a915e81b13592fca62c40b8fbd46a))
* **incident:** close the workstream D QA re-check ([21f76d3](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/21f76d3b44519eac867f89104e1e126e2c50fa68))
* **milestones:** only a negation before the send verb cancels a send ([802204a](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/802204adb42dbb9ba7bcc424c60d98efcff5e1ff))
* **ops:** make smoke test independent of lib/ and satisfy shellcheck ([043e96f](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/043e96f2209148bb18e18cd7f98384b8333de693))
* **search:** fall back to main-thread search when the worker fails ([cbb3333](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/cbb33333137fbfe29990b926962a35949018916e))
* **theme:** underline links in agent replies ([17a251c](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/17a251cac5d5ff0b1a603cf05b6926f8bf2c52f7))
* tidy focus, queued navigation and announcements after QA ([c5878c2](https://github.com/pulkjr/docusaurus-plugin-ai-agent/commit/c5878c2d464afccfdf3ae3f45fc640b000ef28e3))
