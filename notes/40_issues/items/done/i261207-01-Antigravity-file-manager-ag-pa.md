---
schema: 1
id: i261207-01
title: Antigravity (file-manager-ag-parent) で HTML 正本の .md 直接編集後の git commit が hook で止まらない
group: Antigravity フック
created: 2026-12-07
started: 2026-12-07 22:31
closed: 2026-12-07 22:41
from: file-manager-ag-parent
confirmed: true
refs: m261207-2d
---

## 概要 (目的・背景・依頼)

file-manager-ag-parent からの報告 (m261207-2d): file-manager リポジトリで HTML 正本の .md (notes/50_spec/一時ファイル.md や notes/90_rules/local-rules.md) を手で直接編集して git commit した際、hook で止まらずそのままコミットできた。antigravity-hooks に guard-generated-md が未実装（または未適用）のため、対応を検討する。

## やること
- [済] claude-hooks/guard-generated-md.ts を参考に antigravity-hooks/guard-generated-md.ts を実装する
- [済] hooks.json に guard-generated-md を登録し、~/.gemini/config/hooks.json へ反映する
- [済] 単体テストを追加し、全件通過を確認する

## 事前レビュー (2026-12-07 22:31)
- 全体の方針は妥当（`PreToolUse`、`matcher: "write_file|edit_file"`）。
- `common.ts` の `allow()` / `deny()` を使用し、`readHookInput()` が `null` の場合は `allow()` でフェイルセーフにする。
- 引数のパスは `Path ?? TargetFile ?? file_path` を取り出し、相対パス時は `workspacePaths?.[0]` 基準で `resolve` してから `.html` の存在確認を行う（大文字・小文字無視 `/\.md$/i`）。

## 事後レビュー (2026-12-07 22:32)
- 指摘なし。事前レビューの指摘事項がすべて適切に反映されており、フェイルセーフ・パス解決・`hooks.json` 登録・単体テストともに問題なし。
