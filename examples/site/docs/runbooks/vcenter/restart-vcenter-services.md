---
title: Restart vCenter services
tags: [vcenter, outage]
---

# Restart vCenter services

Use this runbook when the vSphere Client is unavailable or returns `503 Service Unavailable`.

## Symptoms

- vSphere Client shows "no healthy upstream" or HTTP 503.
- The `vpxd` service is stopped in the VAMI.

## Check service status

SSH to the vCenter Server Appliance as root and run:

```bash
service-control --status --all
```

## Restart the vpxd service

:::warning
Restarting `vpxd` disconnects all vSphere Client sessions for about 2–5 minutes.
:::

```bash
service-control --stop vmware-vpxd
service-control --start vmware-vpxd
```

## Restart all services

If several services are stopped:

```bash
service-control --stop --all && service-control --start --all
```

## Verify

Log in to the vSphere Client at `https://vcsa01.corp.example/ui` and confirm hosts show as connected.

## Escalation

If services do not start after two attempts, page the virtualization on-call and open a Sev2.
