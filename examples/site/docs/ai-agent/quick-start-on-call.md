---
audience: meta
title: Quick start for on-call
---

# Quick start for on-call

A 60-second tour of the docs agent for the first time you are paged. Everything here runs in your browser.

## 1. Open the agent and ask

Click the robot icon in the top bar and type a question, for example `the portal is slow for everyone`. Answers cite the runbook they came from, and the commands in them are quoted from the docs only. You need an [API key](./api-key.md) once.

## 2. When the AI is down, search still works

The search box at the top (press `/`) and the [search page](/search) never need the AI. If the LLM is slow or unreachable, the agent shows the top keyword matches from the docs for your question, so you can open the runbook anyway.

## 3. Start an incident

Type `/incident Array failover` in the agent box, or use **Incidents** in the top bar. The timeline keeps a UTC clock, your milestones and everything you record. Entries are never deleted: a wrong one is struck through and stays in the record.

## 4. Record output and notes

- Type `/note m: failed over to the standby array` to log a timeline note. The prefix sets the category (see the list with `/help`).
- On a runbook page, choose **Show note controls**, then use **Record output** under a command to paste what it printed. Secrets are flagged before you save. The setting is remembered in this browser.
- Type `/output <pasted output>` to record output on the page you are on without leaving the keyboard.

## 5. Export

Open the incident page, choose the **Report** tab, then **Download markdown**, **Copy markdown** or **Download JSON**. An incident lives only in this browser until you export it, so export before you close the laptop.

## 6. Forgot a command? Ask the page itself

- Type `/help` in the agent box to list every command, note prefix and hotkey. It is answered locally, with no AI request.
- Press `?` anywhere on the page, or use the **Keyboard shortcuts and commands** button in the agent panel, for the same list in a dialog. `Esc` closes it.
