---
schema: 1
id: i261125-01
title: Antigravity (Gemini) 環境への Skill 自動同期とフックの取り込み
group: 複数環境・エージェント連携（2026-11-25 起票）
created: 2026-11-25
started: 2026-12-06 13:39
---

2026-11-25 に利用者の指示で起票。リポジトリ内の Skill (`skills/light-*`) をユーザ global (`~/.gemini/config/skills/`) へ取り込む操作について、common-rules を起点に自動同期できるようにしたい。また、フックについてもユーザ global に取り込みたいが、Claude Code (`~/.claude/settings.json`) と Antigravity (`~/.gemini/config/hooks.json` 等) で設定形式・イベント契約 (matcher、JSON payload、ツール名) が異なるため、その対応方針を決めて適用する。

**やること**

- [未] 計画 `notes/10_plan/p261125-01-Antigravity環境へのSkill自動同期とフック取り込み.md` を作成する
- [未] Skill の自動同期: 冪等な同期スクリプト (例: `tools/80_ops/sync-skills.cmd`) を作成し、common-rules (`workflow-record-rules.md` のセッション開始時等) から実行されるようにする
- [未] フックの取り込み方式決定: Claude Code と Antigravity のフック仕様差分を整理し、アダプタ方式 (ラッパーで判定ロジック共有) か専用スクリプト切り出し方式かを決める
- [未] フックの Antigravity 向け実装と global 配置: 決めた方式に基づき、Antigravity の `hooks.json` から呼べるフック/アダプタを用意して試験する
- [済] tools/80_ops/antigravity-hooks/ に共通入出力ヘルパー (common.ts) と設定例 (hooks.json) を作成する
- [済] 主要フック (copy-transcript.ts, guard-handoff-delete.ts, convert-after-write.ts 等) を claude-hooks を参考に実装する
- [済] antigravity-hooks の単体テストを作成し、全件通過を確認する

## 事前設計レビューと設計方針 (2026-12-06)

`Rules Reviewer` サブエージェントによる事前レビューの指摘を踏まえ、以下の設計方針で実装する。

1. **方式とディレクトリ**:
   - 計画 `p261125-01` では `gemini-hooks/adapter.ts` 案だったが、`tools/80_ops/antigravity-hooks/` に専用スクリプト群として切り出す方式を採用する（後で計画書も合わせる）。
2. **共通入出力ヘルパー (`common.ts`)**:
   - Antigravity のフック契約（stdin: `conversationId`, `workspacePaths`, `transcriptPath`, `toolCall: { name, args }` 等 / stdout: `{ decision: "allow" | "deny" | "ask", reason?: string }`）を型定義し、JSON パース失敗時はフェイルセーフ（止めない側: `allow`）に倒す。
   - 基底ディレクトリの解決は `workspacePaths[0]` → `.git` 探索 → `process.cwd()` の順で行う。
3. **主要フックの設計**:
   - `copy-transcript.ts`: `transcriptPath` および同ディレクトリの `transcript*.jsonl` を対象とし、`etc/history/jsonl/<conversationId>.jsonl` 等へサイズ・mtime 比較付きで差分コピーする。
   - `guard-handoff-delete.ts`: Antigravity の `run_command` ツール（`args.CommandLine`）を対象とし、`引継ぎ*.md` を削除するコマンドを検知する。状態ファイルは `antigravity-handoff-guard` として分離する。
   - `convert-after-write.ts`: `write_file` / `edit_file` 等のファイル書き込みツール（`args.Path`）を対象に、`.ps1` / `.html` / `.cmd` / `.bat` 等を適切な文字コード・改行へ揃える。

## 事後コードレビュー結果 (2026-12-06)

`Rules Reviewer` による事後コードレビュー（`common.ts`, `copy-transcript.ts`, `guard-handoff-delete.ts`, `convert-after-write.ts`, `hooks.json`, `tests/antigravity-hooks.test.ts`）の結果：
- **総合**: 標準モジュールのみで簡潔に実装されており、フェイルセーフ（不正 JSON 時に `allow` で終了コード 0）も機能している。単体テスト 7/7 件パス。
- **確認・留意事項**:
  1. `hooks.json` の `Stop` は `agy-customizations/docs/hooks.md` 仕様通り Flat 配列であり問題なし。絶対パスはテンプレート例としての記載。
  2. `guard-handoff-delete.ts` は簡略版として該当コマンドを常に `deny` する設計（利用者に確認を促すため）。
  3. `copy-transcript.ts` は Antigravity の「1 会話 1 ディレクトリ (`brain/<conversationId>/.system_generated/logs/`)」構造を前提としている。
