---
title: REPLACE - Verb and object, for example "Restart vCenter services"
description: REPLACE - One sentence. What problem this solves and when to use it.
type: runbook
tags: [REPLACE-system, REPLACE-symptom]
owner: REPLACE-team-alias@example.com
lastReviewed: 2026-01-01 # YYYY-MM-DD. The date a person last checked every step.
reviewCadence: 90d # d = days, w = weeks, m = 30-day months, y = 365-day years
# change: standard # Optional. "normal" = needs an approved change ticket, "standard" = pre-approved.
#                  # Planned: the plugin does not read this key yet. Delete the line if this is not a change.
---

# REPLACE - Same as the title

> TEMPLATE NOTE: Copy this file, replace every REPLACE and every line that starts with "TEMPLATE NOTE", and delete this note. Follow the [style guide](style-guide.md). Do not use angle brackets or curly braces outside code blocks: Docusaurus reads this file as MDX.

[REPLACE: Two or three sentences. The symptom a person sees, and what this runbook does about it.]

## When to use this runbook

- [REPLACE: A symptom or alert text, quoted exactly.]
- [REPLACE: Another symptom.]

Do not use this runbook when [REPLACE: the case that needs a different runbook, with a link].

## Before you start

- **Access you need:** [REPLACE: roles, accounts and tools. Name them. Do not paste secrets.]
- **Time to complete:** [REPLACE: for example, about 15 minutes.]
- **Impact:** [REPLACE: what users or services are affected while you work.]
- **Tell first:** [REPLACE: who must know before you start, and how.]

:::danger

[REPLACE: Delete this callout if no step can cause data loss or an outage. Otherwise say which step is destructive and what is lost.]

:::

## Steps

1. [REPLACE: One action.]

   ```powershell
   REPLACE-command-for-step-1
   ```

   Expected result: [REPLACE: what you see when it worked.]

2. [REPLACE: One action.]

   ```powershell
   REPLACE-command-for-step-2
   ```

   Expected result: [REPLACE: what you see when it worked.]

3. [REPLACE: One action. Add a callout before a destructive step.]

   :::danger

   This step [REPLACE: deletes or restarts what]. You cannot undo it. [REPLACE: the check to do first.]

   :::

   ```powershell
   REPLACE-destructive-command
   ```

## Verify

Confirm that the fix worked before you close the work:

1. [REPLACE: A check, with the command and the expected result.]
2. [REPLACE: A check from the user's side, for example "the service page loads".]

If a check fails, go to [Escalation](#escalation).

## Rollback

Use this if the steps made things worse, or the verify checks fail and you cannot fix them.

1. [REPLACE: One action that returns the system to how it was.]

   ```powershell
   REPLACE-rollback-command
   ```

2. [REPLACE: Verify the system is back to its earlier state.]

If a step cannot be rolled back, say so here: [REPLACE: for example "Deleted snapshots cannot be restored. Restore from backup."].

## Escalation

| When                                                 | Who                       | How to reach them          | Have ready                                     |
| ---------------------------------------------------- | ------------------------- | -------------------------- | ---------------------------------------------- |
| [REPLACE: a step fails, or this takes longer than X] | [REPLACE: team or vendor] | [REPLACE: channel or rota] | [REPLACE: ticket number, logs, what you tried] |

## References

- [REPLACE: Vendor article, design doc or related runbook, with a link.]
