---
title: Datastore full
tags: [storage, outage]
---

# Datastore full

VMs pause with "There is no more space for virtual disk" when a VMFS datastore is full.

## Find large snapshots

```powershell
Get-VM | Get-Snapshot | Sort-Object SizeGB -Descending | Select-Object -First 10 VM, Name, SizeGB
```

## Free space

1. Consolidate or delete snapshots older than 72 hours (after confirming with the VM owner).
2. Storage vMotion low-priority VMs to `ds-capacity-02`.

## Escalation

Storage team on-call: `#storage-oncall`.
