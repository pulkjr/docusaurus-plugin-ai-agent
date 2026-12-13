---
title: Patch an ESXi host
type: procedure
tags: [esxi, change]
owner: vmware-team@example.com
---

# Patch an ESXi host

Monthly patching of a single ESXi host. Follow the steps in order. Each step is its own page.

include::[Pre-checks](./01-prechecks.md)

include::[Enter maintenance mode](../../shared/enter-maintenance-mode.md)

include::[Apply the patch](./02-apply-patch.md)

include::[Exit maintenance mode](../../shared/exit-maintenance-mode.md)

## Rollback

If the host fails to boot after patching, select the previous image at boot with `Shift+R`.
