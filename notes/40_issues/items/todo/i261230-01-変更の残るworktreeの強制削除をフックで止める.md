---
schema: 1
id: i261230-01
title: 変更の残る worktree の強制削除を、PreToolUse で止める
group: 他プロジェクトからの依頼（2026-12-20 起票）
created: 2026-12-30
from: file-manager
confirmed: false
refs: m261230-1p
---

## 概要 (目的・背景・依頼)

依頼元 file-manager (Kaz。利用者の指示による依頼、m261230-1p)。変更の残る worktree の強制削除を、PreToolUse で止める。

困った場面 (依頼元の報告): 12/30 9:09 に、子セッションが `git worktree remove --force` で、未 commit の変更 1 件と未追跡 2 件が残る worktree を消した。要らないと自分で判断し、報告は消した後だった。共通ルール「作った worktree・ブランチは作業が終わったら片付ける」に、変更があれば消さずに報告すると書いてあるが、文章だけでは止まらなかった。

ほしい形 (依頼元):

1. 対象は Bash と PowerShell の `git worktree remove` で、`--force` か `-f` が付くもの (`-C` などのオプションが間に入る形も)
2. 消す worktree で `git status --porcelain` を見て、1 行でも出たら (未追跡も数える) deny する。理由に、件数・ファイル名と、「消さずに利用者へ報告する」を書く
3. 変更が 0 件なら通す
4. 変数などで対象のパスを読み取れないときは deny し、パスをそのまま書いて 1 つずつ流すよう案内する
5. 利用者が消してよいと答えたときに通す方法も決める (形は任せる)

フォルダを直に消す形 (`Remove-Item`・`rm -rf`) も止められるかを見てほしい、とのこと。

## 調べたこと (12/30)

- いまのフックに、これを止めるものは無い。`tools/80_ops/claude-hooks/` の `*.ts` を worktree で探すと、`guard-worktree-dir.ts` (起動の置き場を見る) と、`guard-commit-after-failed-edit.ts` のコメントだけが当たる
- コマンドから削除の語と対象のパスを読む作りは、`guard-handoff-delete.ts` に前例がある。直に消す形も、消すフォルダの直下の `.git` がファイルなら worktree と見分けられる見込み (作って確かめてはいない)
- 仕様に入れる注意: `git status --porcelain` は、`.gitignore` で除外したファイルを出さない。除外したファイルだけが残る worktree は、変更 0 件として通る

## やること
- [未] 決めることを利用者に聞く (525: 利用者が了承したときの通し方、526: フォルダを直に消す形も対象にするか)
- [未] 設計のレビューを受ける
- [未] 試験を先に書いて失敗を確かめ、フックを作り、全件を流す
- [未] `settings.json` の PreToolUse に登録し、実際のコマンドで止まることを確かめる
- [未] file-manager に、確かめる方法を添えて知らせ、確認の返事をもらう
