---
title: REPLACE - Verb and object, for example "Patch an ESXi host"
description: REPLACE - One sentence. What this procedure changes and when it is done.
type: procedure
tags: [REPLACE-system, change]
owner: REPLACE-team-alias@example.com
lastReviewed: 2026-01-01 # YYYY-MM-DD. The date a person last checked every step.
reviewCadence: 90d # d = days, w = weeks, m = 30-day months, y = 365-day years
# change: normal # Optional. "normal" = needs an approved change ticket, "standard" = pre-approved.
#                # Planned: the plugin does not read this key yet. Delete the line if this is not a change.
---

# REPLACE - Same as the title

> TEMPLATE NOTE: This file is the procedure page. Each `include::` line below becomes one step. Copy the step page template at the end of this file for each step. Replace every REPLACE and delete every line that starts with "TEMPLATE NOTE". Follow the [style guide](style-guide.md).

[REPLACE: Two or three sentences. What this procedure does, how often it is done, and how long it takes.]

## Before you start

- **Change ticket:** [REPLACE: whether one is needed, and where to record it.]
- **Access you need:** [REPLACE: roles, accounts and tools. Do not paste secrets.]
- **Impact:** [REPLACE: what users or services are affected, and the maintenance window.]
- **Tell first:** [REPLACE: who must know before you start.]

:::danger

[REPLACE: Delete this callout if no step is destructive. Otherwise name the steps that are.]

:::

## Steps

Follow the steps in order. Each step is its own page. Do not start a step until the one before it is verified.

include::[REPLACE: Step 1 title](./01-REPLACE-first-step.md)

include::[REPLACE: Step 2 title](./02-REPLACE-second-step.md)

include::[REPLACE: A shared step, for example "Enter maintenance mode"](../shared/REPLACE-shared-step.md)

> TEMPLATE NOTE: An `include::` line must be alone on its line, as `include::[Title](./path.md)`, with no spaces inside the parentheses. The plugin looks first for a file with the same name next to this page, then for the file at the path. A shared step outside this folder must be copied next to this page before the build (the example site does this with a script). The build summary lists any include it could not resolve.

## Verify

Confirm the whole procedure worked:

1. [REPLACE: A check, with the command and the expected result.]

## Rollback

Use this if a step fails and you cannot fix it.

1. [REPLACE: One action that returns the system to how it was.]

   ```powershell
   REPLACE-rollback-command
   ```

2. [REPLACE: Verify the system is back to its earlier state.]

If a step cannot be rolled back, say so here.

## Escalation

[REPLACE: Who to call when a step fails, how to reach them and what to have ready.]

## Step page template

> TEMPLATE NOTE: Copy the block below into a new file for each step, for example `01-REPLACE-first-step.md`. Keep each step to one action, or a few closely related commands that are done together. Delete this whole section, the heading included, when you are done.

````markdown
---
title: REPLACE - Verb and object
---

# REPLACE - Same as the title

[REPLACE: One sentence. What this step does and why.]

:::danger

[REPLACE: Delete this callout unless this step is destructive. Say what is lost and what to check first.]

:::

```powershell
REPLACE-the-command
```

Expected result: [REPLACE: what you see when it worked.]

## Verify

[REPLACE: How to confirm this step worked, with the expected output.]

## If it fails

[REPLACE: What to check. When to stop and use the rollback on the procedure page.]
````
