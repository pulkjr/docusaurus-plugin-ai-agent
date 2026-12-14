# Style guide for runbooks and procedures

This guide is for people who write and review operations docs that are read at 3 a.m. during an outage, and are also read by the AI agent, which quotes them. Write so that a tired person can follow the page without thinking, and so that the agent can quote it exactly.

Start from a template: [runbook](runbook-template.md) or [procedure](procedure-template.md). Review with the [checklist](review-checklist.md).

## Runbook or procedure?

- A **runbook** is one page that answers "something is wrong, what do I do". It has a symptom, steps, a check and a rollback.
- A **procedure** is a planned piece of work done in a fixed order, often a change, for example patching a host. It is a page with `type: procedure` whose steps are separate pages, pulled in with `include::` lines. The plugin shows "Step 2 of 5", records ticks in the work log, and lets people resume.

If a page is both, write the procedure and link to it from the runbook.

## Write the steps

1. **One action per step.** If a step has "and" in it, split it. A person who ticks a step should be able to say exactly what they did.
2. **Start with a verb.** "Put the host in maintenance mode." Not "The host should be in maintenance mode."
3. **Put every command in a fenced code block** with a language (`powershell`, `bash`, `sql`). The agent quotes commands from code blocks exactly. Do not break a command across lines unless the shell needs it.
4. **One command per block, or a few that are always run together.** Do not mix commands and their output in one block. Show output in its own block, or describe it.
5. **Say what success looks like.** After the command, write "Expected result:" and the text or state the person should see.
6. **Name things exactly.** Use the real host, service or menu names. Where a value changes each time, use an obvious placeholder in the code block, written in capitals with an underscore, such as `HOST_NAME`, and say where to get it.
7. **No secrets, ever.** Do not write passwords, tokens or keys in a doc. Name the vault entry or the person who can issue access.
8. **Keep step pages short.** A page of a procedure is one step. The plugin splits pages by headings (h1 to h3), and the agent reads in chunks. Short pages with clear headings are found and quoted better.

## Verify every step that matters

- Each step that changes something is followed by a check: a command, a screen or a number, with the expected result.
- Put the check under a `## Verify` heading, or on the line after the command. A step is not done until its check passes.
- End the page with a final **Verify** section that proves the whole job worked from the user's side, not only that the commands ran.

## Always give a rollback

- Every runbook and procedure has a `## Rollback` section, even if it says "None. This step cannot be undone. Restore from backup" and links to the restore runbook.
- A rollback is a numbered list in the same style as the steps: one action each, with a check at the end.
- Say where the point of no return is. "After step 4, rollback needs a restore from backup."
- Say when to roll back, and who decides.

## Mark destructive steps

A destructive step deletes data, restarts or stops a service, changes production in a way that is hard to undo, or locks people out.

- Put a callout **directly before** the step, so that nobody reads the command first:

  ```markdown
  :::danger

  This step deletes all snapshots older than 72 hours. You cannot get them back.
  Confirm with the VM owner first.

  :::
  ```

- Say what is lost and what to check first. "Be careful" is not enough.
- Use `:::warning` for steps that are risky but can be undone. Use `:::danger` for steps that cannot be undone.
- Do not use callouts for ordinary notes. If everything is a warning, nobody reads them.

## Titles, headings and links

- Page titles are a verb and an object: "Restart vCenter services", "Patch an ESXi host". The title appears in search, in the step list and in emails to the owner.
- Use headings in order (h1, then h2, then h3). Headings become deep links. Use plain words that stay stable, for example "Verify" and "Rollback". Renaming a heading breaks links that people saved in incident notes.
- Give links meaningful text: "the storage escalation runbook", not "click here".
- Link to other runbooks by their page, not by copying their steps. Use `include::` only for a step that really is shared by several procedures, so there is a single source.
- Text inside images is not searchable and the agent cannot quote it. If a screenshot is needed, add the text of the key value next to it, and describe the image in the alt text.

## Front matter

Every runbook and procedure has this front matter. The templates have it filled in with placeholders.

| Key             | What it does                                                                                                                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | The page title.                                                                                                                                                                                                                               |
| `description`   | One sentence for search results.                                                                                                                                                                                                              |
| `type`          | `procedure` makes the page a procedure with steps from its `include::` lines, and ranks it a little higher in search. Other values, such as `runbook`, are kept as the page type for the search page's type filter.                           |
| `tags`          | Words people search for: the system, the symptom.                                                                                                                                                                                             |
| `owner`         | Who to email about this page: an address or alias, or several separated by commas. If missing, the doc falls back to the procedure's owner, then to the site's `docsOwner`. The key can be changed by the site's `procedure.ownerKey` option. |
| `lastReviewed`  | `YYYY-MM-DD`: when a person last checked every step. An impossible date is ignored.                                                                                                                                                           |
| `reviewCadence` | How often to review: `90d`, `12w`, `6m` or `1y`. The build prints an info list of overdue docs. It never fails the build.                                                                                                                     |
| `change`        | `normal` (needs an approved change ticket) or `standard` (pre-approved). **Planned:** the plugin does not read this key yet, so adding it does no harm. Use it for procedures that are changes.                                               |

Set `lastReviewed` only when someone really did the review, ideally by running the steps in a test environment. Do not bump the date to silence the overdue list.

## Write plainly

- Short sentences. One idea each.
- Present tense and active voice. "The script restarts the service." Not "The service will be restarted."
- No marketing words, jokes or filler. No "simply", "just" or "easily": if it were easy, it would not need a runbook.
- Spell out an abbreviation the first time, unless everyone on call uses it daily.
- Use the same word for the same thing on every page.
- Write numbers and times with units and a time zone. Use UTC in incident docs.

## Make the docs work with the tool

- **Procedures:** one `include::[Title](./path.md)` per line, alone on its line. Keep the step files next to the procedure page. Check the build summary for unresolved includes.
- **Notes during a run:** people record command output against a step. Keep each command in its own block, so that the output can be tied to it.
- **Owners:** the "email the owner" and "Report a problem" buttons use `owner`. Make sure it is a monitored mailbox or alias.
- **Revisions:** the tool records the doc's last commit. Commit docs changes with a clear message, so that the revision means something in an incident record.
- **Secrets in pasted output:** the tool masks secret patterns when text leaves the browser, but that is a safety net. Tell people in the steps not to paste secrets.

## Process

- Every change to a runbook or procedure goes through a pull request with a second person, using the [review checklist](review-checklist.md).
- The reviewer, not only the author, runs the steps in a non-production environment for any new or changed step.
- After an incident, fix the doc in the same week. Use "Report a problem" on the page, or the improvement note from the incident, as the starting point.
