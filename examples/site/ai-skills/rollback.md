---
name: Rollback guidance
description: Find and explain the rollback steps for the current procedure.
command: rollback
context: procedure
tools: [get_procedure, get_doc]
icon: '↩️'
showAsQuickAction: true
args:
  - name: reason
    description: Why you are rolling back (optional)
    required: false
---

The user wants to ROLL BACK the procedure "{{procedure.title}}" ({{procedure.url}}). They are at step {{procedure.currentStep}} of {{procedure.totalSteps}}. Reason: {{args.reason}}.

Read the procedure page with get_doc and find its rollback section. Present the rollback steps that apply given how far they got. If the docs do not have a rollback section, say so clearly.
