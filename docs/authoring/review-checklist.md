# Pull request review checklist for runbooks and procedures

Copy this list into the pull request description. The author ticks each item, and the reviewer checks them again. Items that do not apply are marked "n/a" with a reason. The rules behind each item are in the [style guide](style-guide.md).

## Front matter

- [ ] `title` is a verb and an object, and `description` is one sentence.
- [ ] `type` is `procedure` for a procedure, or `runbook`.
- [ ] `owner` is a mailbox or alias that someone reads.
- [ ] `lastReviewed` is today's date, in `YYYY-MM-DD` form, and a person really did the review.
- [ ] `reviewCadence` is set (`90d`, `12w`, `6m` or `1y`).
- [ ] `tags` include the system and the symptom words people search for.
- [ ] `change` is set to `normal` or `standard` if the page is a change (planned key, no effect yet), or the line is removed.

## Steps

- [ ] Each step is one action and starts with a verb.
- [ ] Every command is in a fenced code block with a language.
- [ ] Each step that changes something has an expected result or a verify check.
- [ ] Values that change each time are shown as clear placeholders and say where to get them.
- [ ] Commands and output are not mixed in one block.
- [ ] The page has a final **Verify** section that checks the result from the user's side.
- [ ] Prerequisites are listed: access, tools, time, impact and who to tell first.

## Safety

- [ ] Every destructive step has a `:::danger` callout directly before it, saying what is lost and what to check first.
- [ ] Risky steps that can be undone use `:::warning`.
- [ ] There is a `## Rollback` section with steps and a check. The point of no return is named, if there is one.
- [ ] There is an **Escalation** section: who, how to reach them and what to have ready.
- [ ] No passwords, tokens, keys or connection strings appear anywhere, including examples.
- [ ] No private hostnames or customer data appear that should not be in the docs repository.

## Structure and links

- [ ] Headings are in order (h1, h2, h3), and "Verify" and "Rollback" keep their usual names.
- [ ] Links have meaningful text, and every link works.
- [ ] Procedure steps use `include::[Title](./path.md)`, one per line.
- [ ] Shared steps are included, not copied by hand.
- [ ] Images have alt text, and any key value shown only in an image is also written as text.
- [ ] The page does not contain angle brackets or curly braces outside code blocks (Docusaurus reads Markdown as MDX).

## Build and test

- [ ] The docs site builds. The `[ai-agent]` build summary lists no unresolved `include::` step for this page, and no invalid `lastReviewed` or `reviewCadence`.
- [ ] The page is found by searching for its symptom and for its title.
- [ ] The reviewer ran every new or changed step in a non-production environment, or the pull request says why that was not possible.
- [ ] The page renders correctly on a narrow screen.

## Review and merge

- [ ] A second person (not the author) reviewed the content. Someone from the owning team approved it, as your review rules require.
- [ ] The pull request title says what changed, and the description links the incident, ticket or "Report a problem" item that caused it.
- [ ] Open reports against this page are answered or linked.
