---
schema: 1
id: i261221-01-d1
title: 513: フック guard-worktree-dir.ts を登録するか
parent: i261221-01
decided: 2026-12-26
chosen: A
---

## 案

- A: 全体に登録する。一覧の未定を外し、register-hooks.ts で Leo に足す。実際の起動で確かめ、file-manager に伝える (恒久)
- B: 使うプロジェクトの .claude/settings.json にだけ登録する (恒久)
