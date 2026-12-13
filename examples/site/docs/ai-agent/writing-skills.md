---
audience: meta
title: Writing agent skills
---

# Writing agent skills

Skills are reviewed, version-controlled prompts that users run with `/command` in the agent. They live in `ai-skills/*.md` in this repo, are validated at build time, and are fixed in each deployed build.

## Format

```md
---
name: Rollback guidance
description: Find the rollback section for the current procedure.
command: rollback
context: procedure # page | procedure | none
tools: [get_procedure, get_doc]
showAsQuickAction: true
# navigate: next          # procedure skills only: open the next/previous step first
args:
  - name: reason
    description: Why are you rolling back?
    required: false
---

Instructions for the model. Placeholders: {{procedure.title}}, {{procedure.url}},
{{procedure.currentStep}}, {{procedure.fromStep}}, {{procedure.totalSteps}}, {{page.title}}, {{page.url}},
{{page.section}}, {{selection}}, {{input}}, {{args.<name>}}
```

## Review

- Add `ai-skills/ @your-org/docs-maintainers` to `CODEOWNERS` so skill changes need approval.
- Run `npm run validate:skills` (`docusaurus ai-agent:validate`) in CI for fast feedback.
- Invalid skills (unknown tools, unknown placeholders, duplicate commands) fail the build.
