---
title: Enter maintenance mode
---

# Enter maintenance mode

Put the ESXi host into maintenance mode so DRS evacuates running VMs.

```powershell
Get-VMHost esx01.corp.example | Set-VMHost -State Maintenance -Evacuate
```

## Verify

The host shows **(Maintenance Mode)** and has no powered-on VMs.
