---
title: Exit maintenance mode
---

# Exit maintenance mode

```powershell
Get-VMHost esx01.corp.example | Set-VMHost -State Connected
```

## Verify

The host is connected and DRS starts placing VMs on it.
