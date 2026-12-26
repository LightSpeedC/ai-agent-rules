---
schema: 1
id: i261221-01
title: 子セッションの worktree を、プロジェクトが決めた置き場の外に作る起動をフックで止める
group: 他プロジェクトからの依頼（2026-12-20 起票）
created: 2026-12-21
started: 2026-12-21 19:00
from: file-manager
confirmed: false
---

## 概要 (目的・背景・依頼)

依頼元 file-manager (利用者経由)。ローカルルールで子の worktree を _wt/<子の名前> と決めていたが、親が start_session を use_worktree: true で呼び、.claude/worktrees/ に作った。PreToolUse (mcp__ccd_session__start_session) で、置き場を決めているプロジェクトでは、置き場の外に作る起動を止め、正しい指定をメッセージで示す。置き場はプロジェクトごとに指定できる形。cwd は OS の区切り (Windows は \) で渡さないと道具に断られる。このツールにフックが効くかは未確認。

## やること
- [済] フックと試験を作り、rules-review の指摘 (proposal_id の素通り・相対パスの案内・subst・下位フォルダ等) を直す
- [未] settings.json の PreToolUse に登録し、実際の起動で deny されることと env が渡ることを確かめる
- [未] file-manager に使い方 (env の指定) を伝え、確認の返事をもらう。やらないこと: hand_off_to_session・EnterWorktree・Agent の isolation
- [済] settings.json の PreToolUse に登録した (決定 513-A、12/26 Leo)。登録したコマンドの試走では、置き場を _wt にすると deny、無ければ何も出さない
- [着手] file-manager に使い方を伝えた (12/26 m261226-18)。実際の起動で止まるかの確認の返事を待つ
