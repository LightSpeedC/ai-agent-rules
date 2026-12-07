---
schema: 1
id: i261207-02
title: antigravity-hooks に check-choice-numbers, guard-git-add-all, guard-utc-in-record を追加
group: Antigravity フック
created: 2026-12-07
started: 2026-12-07 22:35
closed: 2026-12-07 22:37
---

## 概要 (目的・背景・依頼)

claude-hooks を参考に、antigravity-hooks へ check-choice-numbers.ts, guard-git-add-all.ts, guard-utc-in-record.ts を移植し、hooks.json とテストを追加する。

## やること
- [済] guard-git-add-all.ts, guard-utc-in-record.ts, check-choice-numbers.ts を antigravity-hooks へ実装する
- [済] hooks.json に上記 3 フックを登録し、~/.gemini/config/hooks.json へ反映する
- [済] 単体テストを追加し、全件通過を確認する

## 事前レビュー (2026-12-07 22:36)
- **共通**: `common.ts` の `AntigravityHookInput` / `allow()` / `deny()` / `findBase()` を使い、`null` 時は `allow()` でフェイルセーフにする。
- **`guard-git-add-all.ts`**: `run_command` の `args.CommandLine` を検査する。判定ロジックは `claude-hooks` から流用。
- **`guard-utc-in-record.ts`**: `write_file` / `edit_file` のパス（`Path ?? TargetFile ?? file_path`）と内容（`Content ?? CodeContent ?? content`、`Replacement ?? ReplacementContent ?? new_string`、および `Edits` / `ReplacementChunks` 配列）を検査する。
- **`check-choice-numbers.ts`**: `Stop` フックで `transcriptPath` から最後の応答テキストを抽出し、`~/.ai-agent-tools/numbers/` の予約番号と照合する。無限ループ防止のため `allow(reason)` で通知（または状態管理）する。

## 事後レビューと修正 (2026-12-07 22:36)
- ⚠️ `check-choice-numbers.ts` の `project-uuid.txt` 読み込みで `^uuid:` のみを見ていたため、実際のキー `project_uuid:` にマッチしないバグを指摘された。
- 対応: `/^(?:project_)?uuid:\s*([0-9a-f-]+)/mi` へ修正し、テストのフィクスチャも `project_uuid:` に合わせた。その他は問題なし。
