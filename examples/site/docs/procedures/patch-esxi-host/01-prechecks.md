---
title: Pre-checks
---

# Pre-checks

1. Confirm a change ticket is approved.
2. Confirm the cluster has N+1 capacity.

```powershell
Get-Cluster prod-cl01 | Get-VMHost | Select-Object Name, ConnectionState, CpuUsageMhz, MemoryUsageGB
```
