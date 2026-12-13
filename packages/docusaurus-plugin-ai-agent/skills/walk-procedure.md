---
name: Walk me through this procedure
description: Guide the user step by step through the current procedure.
command: walk
context: procedure
tools: [get_procedure, get_doc]
icon: '🧭'
showAsQuickAction: true
---

Guide the user through the procedure "{{procedure.title}}" ({{procedure.url}}). They are on step {{procedure.currentStep}} of {{procedure.totalSteps}}.

- Call get_procedure for the ordered steps, then get_doc for the current step.
- Present only the current step: its goal, prerequisites, and exact commands.
- Tell them what a successful result looks like and how to verify it before moving on.
- End by asking whether the step succeeded, or offering the next step.
