---
schema: 1
id: i261227-03-d2
title: 532: safe-push の印があるとき、index.lock をどう扱うか
parent: i261227-03
decided: 2026-12-31
chosen: A
---

## 案

- A: 印 (.git/safe-push-pull.json) があるときは、ロックを消さずに、触らないよう知らせる (恒久)
