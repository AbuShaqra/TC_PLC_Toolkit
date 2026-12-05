---
name: fork-claude-md-process-rules-are-upstream
description: The STruC++ fork's CLAUDE.md "Autonomy development rules" are the upstream author's process, not the user's — follow the fork's HANDOFF.md flow
metadata:
  type: feedback
---

On the STruC++ fork, do not follow the "Autonomy development rules" block in its CLAUDE.md (MisterFlow,
Jira-keyed `feature/`/`bugfix/` branches, a confirmation before each commit/push/PR/merge). They come from the
upstream author's company; the user does not use them. Leave the block in CLAUDE.md unchanged (the fork stays close
to upstream); its build, architecture and code conventions still apply.

**Why:** a session reading the fork's CLAUDE.md sees MANDATORY-sounding rules that contradict how every fork PR since
#223 was made (`fix/s<N>-<topic>` branches, squash-merged after review). A reviewer flagged the conflict on fork #243;
the user ruled on 2026-12-03 (recorded in the fork's HANDOFF.md, fork #244).

**How to apply:** work the fork by its HANDOFF.md "How work is done here": a `fix/s<N>-<topic>` branch, a PR into
`development`, review, recheck, squash-merge. Still run lint, format:check, typecheck, build and test:coverage with
g++ before a PR — `development` has no CI.
