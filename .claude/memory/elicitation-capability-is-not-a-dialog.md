---
name: elicitation-capability-is-not-a-dialog
description: An MCP client that advertises elicitation may still decline every form unseen (Claude Code's VS Code panel does) — never make a needed yes depend on elicitation alone.
metadata:
  type: project
---

A client's `elicitation` capability says it *accepts* `elicitation/create`, not that a person will see the
form. Treat a `decline` as "maybe nobody was asked", and give any confirmation that gates real work a
second channel the toolkit controls.

**Why:** 2026-12-02, `xae_build` from Claude Code's VS Code chat panel came back `declined` three times in a
row while the user was waiting to click Accept and never saw a prompt. The panel advertises elicitation but
cannot render it, and answers `{"action":"decline"}` silently (Claude Code changelog 2.1.333 added a notice
for exactly this). The server's code was correct; the only way left to build was to turn the confirmation
off. Diagnosing it cost several build attempts and a docs lookup.

**How to apply:** when a tool result says the user declined but the user says they saw nothing, suspect the
client before the server. For a new confirmation, design the fallback first (the XAE one asks in the TC
Toolkit VS Code window: `docs/superpowers/specs/2026-12-02-xae-confirm-in-vscode-design.md`). In
error text, name both ways past the refusal, since the agent relays it to a user who saw no question.

Related: [[verify-before-declaring-impossible]].
