---
title: Apply the patch
---

# Apply the patch

```bash
esxcli software profile update -d /vmfs/volumes/ds-iso/ESXi-8.0U3-depot.zip -p ESXi-8.0U3-standard
reboot
```

## Verify

```bash
vmware -vl
```
