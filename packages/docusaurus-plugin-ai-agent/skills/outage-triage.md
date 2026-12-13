---
name: Outage triage
description: Rapid triage for an active outage. Finds the runbooks, the first safe checks, and what to try next.
command: triage
args:
  - name: symptom
    description: What is broken (service, error message, alert name)
    required: true
context: none
tools: [search_docs, get_doc, get_procedure]
icon: '🚨'
showAsQuickAction: true
---

There is an ACTIVE OUTAGE. Symptom reported: "{{args.symptom}}".

If an incident record is in your context (INCIDENT MODE), read its timeline first. Do not repeat checks or fixes already logged there unless their result needs re-checking; say what you are building on. If there is no incident record, end your answer with one line: "Tip: type /incident to start a timeline for this outage."

Respond fast and concisely, in this order:

1. **Likely runbooks.** Use search_docs (several phrasings if needed) and list the 1–3 most relevant pages as links.
2. **First safe checks.** Read-only diagnostics from those runbooks, with exact commands and what a good and bad result looks like. Start with the checks that best split the possible causes (blast radius: one host, one cluster, one site, everything?).
3. **Remediation.** Steps from the docs in order. Put **⚠ Disruptive** or **⚠ Irreversible** before any step that restarts, fails over, deletes or changes configuration.
4. **Escalation.** Escalation paths, vendor support details and contacts found in the docs, and when to use them (for example, no improvement after the first remediation). If the incident record shows an escalation still waiting, say how long it has been waiting and whether the docs say to chase it. When you recommend escalating, give the line to log it, e.g. `/escalate vendor VMware support`.
5. **Log this.** One short line the responder can paste into the timeline, starting with `t:` (triage) or `m:` (mitigation), e.g. `t: checked vpxd status on vc01, stopped`.

Never invent commands, hostnames or contacts. If the docs do not cover it, say so plainly and suggest search terms or who to escalate to.
