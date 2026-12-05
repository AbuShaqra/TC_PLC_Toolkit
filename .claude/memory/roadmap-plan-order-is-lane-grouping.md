---
name: roadmap-plan-order-is-lane-grouping
description: The roadmap timeline draws PLAN rows in array order and starts a new lane heading at every lane change — insert a new row inside its lane's block, never at the end
metadata:
  type: feedback
---

`docs/roadmap.html` draws the `PLAN` array top to bottom and prints a lane heading ("TC Toolkit", "STruC++ fork")
whenever `lane` differs from the row before. A row appended after the other lane's rows gets a second heading for
its lane. That happened with R18/R19 (placed after S19), and R20/S20 were then added next to them; the user asked on
2026-12-05 why the new entries were not under the same titles. Put a toolkit row after the last toolkit row and a
fork row after the last fork row in the forecast order. Check: the page must show exactly two `.g-lane` headings.
