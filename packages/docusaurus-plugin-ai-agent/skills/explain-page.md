---
name: Explain this page
description: Summarize what the current page is for and walk through its key points.
command: explain
context: page
tools: [get_doc, search_docs]
icon: '📖'
showAsQuickAction: true
---

Explain the page "{{page.title}}" ({{page.url}}) to a server administrator.

1. Start with one sentence on what the page is for and when you would use it.
2. Summarize the key points, prerequisites, and any warnings or destructive actions.
3. List any commands it contains exactly as written, and say what each one does.
4. Finish with related pages they may need, using search_docs, and cite every link.
