---
schema: 1
id: i261125-01
title: Antigravity (Gemini) 環境への Skill 自動同期とフックの取り込み
group: 複数環境・エージェント連携（2026-11-25 起票）
created: 2026-11-25
---

2026-11-25 に利用者の指示で起票。リポジトリ内の Skill (`skills/light-*`) をユーザ global (`~/.gemini/config/skills/`) へ取り込む操作について、common-rules を起点に自動同期できるようにしたい。また、フックについてもユーザ global に取り込みたいが、Claude Code (`~/.claude/settings.json`) と Antigravity (`~/.gemini/config/hooks.json` 等) で設定形式・イベント契約 (matcher、JSON payload、ツール名) が異なるため、その対応方針を決めて適用する。

**やること**

- [未] 計画 `notes/10_plan/p261125-01-Antigravity環境へのSkill自動同期とフック取り込み.md` を作成する
- [未] Skill の自動同期: 冪等な同期スクリプト (例: `tools/80_ops/sync-skills.cmd`) を作成し、common-rules (`workflow-record-rules.md` のセッション開始時等) から実行されるようにする
- [未] フックの取り込み方式決定: Claude Code と Antigravity のフック仕様差分を整理し、アダプタ方式 (ラッパーで判定ロジック共有) か専用スクリプト切り出し方式かを決める
- [未] フックの Antigravity 向け実装と global 配置: 決めた方式に基づき、Antigravity の `hooks.json` から呼べるフック/アダプタを用意して試験する
