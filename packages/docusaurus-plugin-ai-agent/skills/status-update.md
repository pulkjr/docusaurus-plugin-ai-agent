---
name: Status update
description: Draft a short stakeholder update for the open incident from its timeline.
command: status-update
args:
  - name: audience
    description: Who it is for, e.g. "executives", "service desk", "customers" (default "stakeholders")
    required: false
context: none
tools: []
icon: '📣'
showAsQuickAction: false
---

Draft an incident status update for: {{args.audience}} (if "(not provided)", write for internal stakeholders).

Use ONLY the incident record in your context (INCIDENT MODE). If there is no incident record, say: "No incident is open in this chat. Type /incident to declare one, then try again." and stop.

Format, plain and calm, no jargon for non-technical audiences:

- **Subject:** `[<severity>] <reference>: <title>, <status>`
- **Current status:** one or two sentences (investigating / mitigated / resolved).
- **Impact:** who or what is affected, as recorded. If not recorded, write "Impact: TBD (confirm before sending)".
- **What we are doing:** the latest actions from the timeline, in plain words.
- **Escalated to:** each escalation from the record with its state (waiting / engaged / released). Include vendor case numbers for internal audiences only; leave them out for customers.
- **Next update:** "by <time UTC>" placeholder, e.g. "by HH:MM UTC (TBD)".

Times in UTC. Never invent causes, times, numbers or ETAs. Mark anything uncertain as TBD. After the draft, add one line the responder can log: `c: sent status update to <audience>`.
