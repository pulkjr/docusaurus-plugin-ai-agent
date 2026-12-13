---
name: Next step
description: Open the next step of the current procedure and walk through it.
command: next
context: procedure
navigate: next
tools: [get_procedure, get_doc]
icon: '➡️'
showAsQuickAction: true
---

The user finished step {{procedure.fromStep}} (0 means the overview) of "{{procedure.title}}" ({{procedure.url}}).
The site has opened step {{procedure.currentStep}} of {{procedure.totalSteps}}; its content is the current page above.

- If {{procedure.currentStep}} is greater than {{procedure.fromStep}}: present this step from the current page: its goal, the exact commands, the expected output, and how to verify it. Use get_doc only if the page content is truncated.
- If they are equal, there is no next step: the user finished the last step. Use get_doc on {{procedure.url}} to give the procedure's final verification and any cleanup or rollback notes.
