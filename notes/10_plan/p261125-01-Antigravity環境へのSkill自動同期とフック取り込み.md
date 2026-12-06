# p261125-01 Antigravity (Gemini) 環境への Skill 自動同期とフック取り込みの計画

> 📅 作成: 2026-11-25 / 更新: 2026-11-25

[トップへ戻る](../../README.md)

## 1. 背景と目的

ai-agent-rules で管理している各 Skill (`skills/light-*`) を Antigravity のユーザ global 設定 (`~/.gemini/config/skills/`) へ取り込む作業が発生した。今後新しい Skill の追加や環境の再構築時にも人手を介さず `common-rules` を起点に自動で同期されるようにする。
また、フック機能（直前の英語判定、引継ぎ削除防止、文字コード揃え等）についてもユーザ global に取り込みたいが、Claude Code と Antigravity でフックの呼び出し仕様や入出力フォーマットが異なるため、安全かつ保守性の高い取り込み方式を設計して導入する。

## 2. 差分と要件の整理

### 2.1 Skill の同期
- **配置先**: `~/.gemini/config/skills/<skill-name>`
- **形式**: リポジトリ内 `skills/<skill-name>` へのシンボリックリンク（実体パス）
- **要件**:
  - 何度実行しても同じ状態になる（冪等性）。
  - セッション開始時（またはルール読み込み・更新時）に指示に基づき自動で呼び出される。

### 2.2 フックの仕様差分

| 項目 | Claude Code (`~/.claude/settings.json`) | Antigravity (`~/.gemini/config/hooks.json`) |
|---|---|---|
| **設定ファイル** | 単一の `settings.json` の `hooks` プロパティ | グローバル設定ルートの `hooks.json` |
| **定義構造** | イベント名ごとにコマンド配列 | 各名前付きフック配下にイベント配列（`matcher` でツール名マッチング） |
| **ツール名** | `Bash`, `Edit`, `Write`, `View` 等 | `run_command`, `edit_file`, `write_file`, `read_file` 等 |
| **stdin** | イベントごとの個別JSONペイロード | 共通メタデータ ＋ `toolCall: { name, args }` |
| **stdout / 判定** | エラー文字列や戻り値 | `{ decision: "allow" | "deny" | "ask", reason: "..." }` |

## 3. 実装計画（作業ステップ）

### フェーズ 1: Skill の自動同期スクリプトとルールの作成
1. **同期スクリプトの作成**:
   - `tools/80_ops/sync-skills.ps1` および cmd ランチャ `sync-skills.cmd` を作成。
   - `skills/` 配下の各ディレクトリを走査し、`~/.gemini/config/skills/` にシンボリックリンクが存在しない場合のみ作成する。
2. **ルールの更新**:
   - `rules/workflow-record-rules.md` の「セッションを開き直したとき」等に、環境に合わせた Skill 同期コマンドの実行ルールを追加する。

### フェーズ 2: フック取り込み方式の設計とアダプタ作成
1. **取り込み方針の決定**:
   - **アダプタ方式（推奨）**: Antigravity の `hooks.json` から汎用アダプタ `tools/80_ops/gemini-hooks/adapter.ts` を呼ぶ。
   - アダプタが stdin を受けて tool 名・引数を Claude フック互換の形式に変換し、既存のフック判定ロジックを呼んで結果を Antigravity の `{ decision, reason }` に変換して返す。
2. **対象フックの選定**:
   - まず適用する重要フック（例: `guard-english-before-tool`, `guard-handoff-delete`, `convert-after-write` 等）を特定。
3. **テストの追加**:
   - Antigravity 向けの入出力フォーマットに対する単体テストを作成し、意図通り allow/deny が返ることを確認する。

### フェーズ 3: global 設定への配置と動作確認
1. `~/.gemini/config/hooks.json` に設定を反映。
2. 実際に Antigravity 上でツール実行時のフック発火を検証する。
