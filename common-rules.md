# セキュリティルール

@rules/security-rules.md
<!-- 機密情報の扱い・パスの露出・アクセス範囲に関わる作業をするときは `rules/security-rules.md` を読み、その指示に従うこと。 -->

# プロジェクトフォルダ構成

<!-- 新規プロジェクトを作成するとき、ファイルの置き場や名前を決めるとき、ローカルルールを書くときは、Skill ツールで `light-project-layout` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-project-layout/SKILL.md` を読む。 -->

# ワークフロールール

## 進め方の原則

@rules/workflow-principles-rules.md
<!-- 作業の進め方（修正の単位・実装順序・課題管理・範囲・案の出し方等）を決めるときは `rules/workflow-principles-rules.md` を読み、その指示に従うこと。 -->
<!-- 機能を足す・動きを変える・課題を実装する・資料を書く・作業がひと区切りついたときは、Skill ツールで `light-feature-workflow` を呼び、その指示に従うこと。 -->
<!-- 課題を立てる・読む・状態を変える・閉じる・保管するときは、Skill ツールで `light-issue-management` を呼び、その指示に従うこと。 -->

## 確認と失敗

@rules/workflow-confirm-rules.md
<!-- コミット・ファイル削除・ルール反映等、取り消しにくい操作を行うときは `rules/workflow-confirm-rules.md` を読み、その指示に従うこと。 -->

## 共有環境の使い方

<!-- PlayWright・ai-chat-lite (aichat の待受け・発言・周知)・Computer UseによるChrome操作・外部URLへのアクセス手段を使うときは、Skill ツールで `light-shared-env` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-shared-env/SKILL.md` を読む。 -->

## git の使い方

<!-- git のブランチ運用・コミット・タグ・マージ・リモートリポジトリ・.gitignore を扱うとき、GitHub に投稿するときは、Skill ツールで `light-git` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-git/SKILL.md` を読む。 -->

## 記録と運用

@rules/workflow-record-rules.md
<!-- 会話の記録が大きくなった・引継ぎを書く、読むときは、Skill ツールで `light-session-handover` を呼び、その指示に従うこと。 -->
<!-- 班 (班長と作業者の子セッション) を作る・増やす・片付ける、班長や作業者として動くときは、Skill ツールで `light-team` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-team/SKILL.md` を読む。 -->
<!-- セッション運用・cron・ルールの更新タイミング等を扱うときは `rules/workflow-record-rules.md` を読み、その指示に従うこと。 -->
<!-- セッション制限の報告・cron の仕込みと空回り・subst のドライブでの開き直し・1 日の振り返り・/feedback を扱うときは、Skill ツールで `light-record-ops` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-record-ops/SKILL.md` を読む。 -->

## 言語表記

@rules/language-rules.md
<!-- 生成する文言・応答・日時表記・URLの書き方を決めるときは `rules/language-rules.md` を読み、その指示に従うこと。 -->

# コーディングルール

@rules/coding-rules.md
<!-- コード（ps1・cmd・js/ts 等）を作成・編集するときは `rules/coding-rules.md` を読み、その指示に従うこと。 -->
<!-- cmd・bat・ps1 の文字コード、コードページ、FFI、Bun、同期 API、ログの日時、スクリプトの表示やコメントを扱うときは、Skill ツールで `light-coding-details` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-coding-details/SKILL.md` を読む。 -->

# SQLite の大原則

<!-- SQLite（node:sqlite・sqlite3 等）を扱うときは、Skill ツールで `light-sqlite` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-sqlite/SKILL.md` を読む。 -->

# DB 定義のルール

<!-- DB のテーブル・列・索引を定義・変更するときは、Skill ツールで `light-db-schema` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-db-schema/SKILL.md` を読む。 -->

# 性能

@rules/performance-rules.md
<!-- 処理の速さ・メモリ・CPU の使い方を作る・変えるときは `rules/performance-rules.md` を読み、その指示に従うこと。 -->

# 堅牢性

@rules/robustness-rules.md
<!-- ファイル・DB に書く処理、外から受け取るデータを読む処理、失敗したときの動きを作るときは `rules/robustness-rules.md` を読み、その指示に従うこと。 -->

# 保守性

@rules/maintainability-rules.md
<!-- ファイルの分け方・資源の後始末・コメントの書き方を決めるときは `rules/maintainability-rules.md` を読み、その指示に従うこと。 -->

# Windows のデスクトップアプリ

<!-- Win32 の画面 (窓・DPI・IME・GDI・COM) を持つアプリを作る・試験するとき、試験・調べで他のアプリを起動するとき、入力欄・メニューの項目を足すときは、Skill ツールで `light-windows-desktop` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-windows-desktop/SKILL.md` を読む。 -->

# テストのルール

<!-- テストを作成・編集・実行するとき、不具合を直すとき、機能を足すときは、Skill ツールで `light-test` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-test/SKILL.md` を読む。 -->

# シェル実行ルール

@rules/shell-rules.md
<!-- コマンドを実行するとき、ps1・cmd・bat 等のスクリプトを書くときは `rules/shell-rules.md` を読み、その指示に従うこと。 -->
<!-- PowerShell・cmd・ps1 を書く・動かすとき、昇格・タスクスケジューラ・残ったプロセス・検索が 0 件のときは、Skill ツールで `light-shell-details` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-shell-details/SKILL.md` を読む。 -->

# クラウド作業のルール

<!-- クラウドの環境 (環境変数 `CLAUDE_CODE_REMOTE` が `true`) や作り直されない Linux の VM で作業するときは、Skill ツールで `light-cloud` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-cloud/SKILL.md` を読む。 -->

# HTMLデザインルール

<!-- HTML を作成・編集するとき、資料の置き場を決めるときは、Skill ツールで `light-html` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-html/SKILL.md` を読む。 -->

# HTML でログを出力する

<!-- ログを HTML で出力するときは、Skill ツールで `light-html-log` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-html-log/SKILL.md` を読む。 -->

# ドキュメントの作成日・更新日

@rules/doc-date-rules.md
<!-- ドキュメントを作成・更新するときは `rules/doc-date-rules.md` を読み、その指示に従うこと。 -->

# 仕様の書き方と置き場

<!-- 動作を決めたとき、仕様を資料にするとき、他プロジェクトに使い方を見せるときは、Skill ツールで `light-spec` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-spec/SKILL.md` を読む。 -->

# 学習資料の作成ルール

<!-- 勉強会資料・学習資料を作成・編集するときは、Skill ツールで `light-tutorial` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-tutorial/SKILL.md` を読む。 -->

# 説明の動画の作成ルール

<!-- 説明の動画を HTML で作る・直すときは、Skill ツールで `light-video` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-video/SKILL.md` を読む。 -->

# HTML→Markdown 変換ルール

<!-- HTML を Markdown に変換するとき (html2md を流すとき)、または Markdown を新規作成するときは、Skill ツールで `light-markdown` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-markdown/SKILL.md` を読む。 -->

# GitHub Pages 公開ルール

<!-- GitHub Pages を公開するとき、Pages を公開しているリポジトリへ push したときは、Skill ツールで `light-github-pages` を呼び、その指示に従うこと。Skill が使えない環境では `skills/light-github-pages/SKILL.md` を読む。 -->

# Obsidianメモリ連携ルール

@rules/obsidian-rules.md
<!-- Obsidian Vaultをメモリとして使うとき（ロード・保存）は `rules/obsidian-rules.md` を読み、その指示に従うこと。 -->
