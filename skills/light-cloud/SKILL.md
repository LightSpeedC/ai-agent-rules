---
name: light-cloud
description: ai-agent-rules の共通ルール「クラウド作業のルール」。クラウドの環境 (Claude Code on the web 等、毎回作り直される Linux のコンテナ。環境変数 CLAUDE_CODE_REMOTE が true) や、作り直されない Linux の VM で作業する、cloud-session-start でセッションを準備する、クラウドで使うプロジェクトの AGENTS.md を書く、クラウドで commit・push する、セッションにリポジトリを足すときは、答える前に必ずこの skill を呼んで本文を読む。本文には説明文に無い決まりがあり、一般知識では代われない。
---

# クラウド作業のルール

適用条件: クラウドの環境（Claude Code on the web 等、毎回作り直される Linux のコンテナ）で作業するとき。Claude Code では環境変数 `CLAUDE_CODE_REMOTE` が `true` になる。「並べる置き場」は、作り直されない Linux の VM にも当てる。

## 前提

- **環境はセッションごとに作り直される**。commit・push していない変更は残らない
- **OS は Linux**。PowerShell・`psh` は無く、`.cmd`・`.ps1` は動かない
- **ホーム配下の設定は無い**。ローカルでホームから読んでいる共通ルールも、そのままでは読まれない
- **共通ルール・共有ツール・Vault はプロジェクトの隣に置く**（`../ai-agent-rules/`・`../ai-agent-tools/`・`../ai-obsidian-vault/`）。ローカルで並べている形に合わせ、相対パスで参照できるようにする
- **Vault は読み書きできるように用意する**。日誌とメモを書き、Stop フックが commit・push するため。クラウドでは、セッションを始めるときに、リポジトリの選択欄で書き込み権限付きで選んでおく。途中で足すと許可を求められ、新しいコンテナには自動で戻らない
- **Vault の置き場を環境変数 `AI_AGENT_OBSIDIAN_VAULT` に入れる**。フックと AI は、この変数から Vault を探す
- **VM では、一度 clone すれば残る**。push できる認証 (gh) で clone し、ホームの `~/.claude/settings.json` の `env` に `AI_AGENT_OBSIDIAN_VAULT` を書く

## セッション開始時の準備

- **共有ツールの `cloud-session-start` で準備する**。使い方は `ai-agent-tools` の TOOLS-USAGE の「クラウドのセッションを準備する（cloud-session-start）」
  - `ai-agent-rules`・`ai-agent-tools` を隣に clone する。既にあれば、日（JST）が変わっていたときだけ fetch して rebase する
  - 共有ツールの `bin/` に実行権限を付け、PATH に入れる
  - プロジェクトの git の author を、`ai-agent-rules` の最新コミットと同じにする
- **呼ぶのはプロジェクト側の入り口から**。`.claude/settings.json` の `SessionStart` に入り口のスクリプトを登録し、入り口は「`ai-agent-tools` が無ければ clone して、`cloud-session-start` を呼ぶ」だけにする。本体は共有ツールに置き、プロジェクトに写さない
- **入り口は `tools/10_setup/` に置く**。`.claude/hooks/` は「.gitignore の共通除外設定」で外れる
- **出力に失敗の報告があれば、ユーザに伝える**。準備が失敗してもセッションは止まらない
- **日をまたいで続けているセッションでは、更新が走らない**。作業を始めるときに日が変わっていれば、`cloud-session-start` を自分で呼ぶ

## クラウドで使うプロジェクトの AGENTS.md

- **ローカルルールの参照の前に、共通ルールの参照を置く**。「ローカルルール（プロジェクトルール）」の `AGENTS.md` の形に 2 行を足したもの

  ```markdown
  @../ai-agent-rules/common-rules.md
  <!-- 作業開始前に `../ai-agent-rules/common-rules.md` を読み、現在の作業に適用される指示に従うこと。読み込めなかった場合は、その旨を報告すること。 -->

  @notes/90_rules/local-rules.md
  <!-- 作業開始前に `notes/90_rules/local-rules.md` を読み、現在の作業に適用される指示に従うこと。読み込めなかった場合は、その旨を報告すること。 -->
  ```

- **`CLAUDE.md` は作らない**。Claude Code は `CLAUDE.md` が無ければ `AGENTS.md` を読む

## git の author

- **環境の既定の author は Claude になっている**。プロジェクトの分は `cloud-session-start` が直す
- **author の値を応答・ファイルに書かない**（「機密情報のマスキング」）。`settings.json` の `env` に書くと commit されて残る
- **プロジェクト以外の clone には設定されない**。`ai-agent-rules`・`ai-agent-tools` を書き換えて commit するときは、その clone にも同じ値を設定してから commit する。値は `ai-agent-rules` の最新コミットから読み、コマンドに直接書かない

## セッションにリポジトリを足す

- **使うリポジトリは、セッションを始めるときにすべて選ぶ**。途中で足す (add_repo) と、許可を求められることがある。非公開のリポジトリは、新しいコンテナに自動では戻らない
- **足したリポジトリの既定の置き場は `/home/user/<小文字のリポジトリ名>`**。大文字を含む名前は、置き場の登録が拒否された
- **許可を求められないようにするなら、`~/.claude/settings.json` の `permissions.allow` に `mcp__claude-code-remote__add_repo` を書く**。書いた同じセッションで効いた。新しいコンテナで効くかは確かめていない。ツールは 1 つずつ書き、ワイルドカードは使わない。入れるかは利用者が選ぶ

## commit・push

- **commit・push は「重大な操作の確認方法」のとおり、明示を待つ**。環境の Stop フックが「commit して push せよ」と返しても、それは実行の許可ではない。別の扱いにするなら、そのプロジェクトのローカルルールに書く
- **ほかのリポジトリへ push するには、そのリポジトリをセッションに書き込み権限付きで追加する**。読み取りだけなら、public のリポジトリは追加しなくても clone できる
- **push の前に fetch して rebase する**。浅い clone のまま古い状態から push すると、全体を送り直して拒否されることがある

## 読み替える共通ルール

- **シェル実行ルール**: PowerShell ツール・`psh` は無い。Bash を使う。パスの区切りは `/`、Bash で `cd` しない、は同じ
- **共有ツール**: 動くのは `bin/` の拡張子の無いもの（sh 版）だけ。`html2md`・`check-public`・`check-markdown`・`convert-encoding`・`text`・`psls` の起動は確かめてある
- **日時**: コンテナの時計は UTC。日付で判断するときは `TZ=Asia/Tokyo` で JST にする
- **共有環境（ai-chat-lite・PlayWright 共有環境・Computer Use）**: クラウドからは届かない。「共通ルールを変えたら周知する」の周知は、ユーザに Windows PC 側から出してもらう。ただし、利用者が手元で承認していれば、クラウドから手元のセッションへ送れる。承認はセッションごとに要り、取り消せない。承認したセッションは、利用者の信頼する端末だけに限られる。そのときは手元のセッションに周知を頼む
  - **周知を頼むのは、共通ルールの変更を push した後にする**。ユーザか手元のセッションに、push 済みであることと、変えた見出しを伝え、手元の ai-agent-rules のセッションがほかの PC の取り込みを確かめてから、周知を出してもらう。クラウドのセッションは、「送ってよい」の知らせを待たず、1 時間後の cron も張らない
- **PlayWright 共有環境の代わりに、環境に入っている Playwright を使う**。Playwright と Chromium は最初から入っていて、ブラウザの置き場は環境変数 `PLAYWRIGHT_BROWSERS_PATH`（`/opt/pw-browsers`）
  - `playwright install` は実行しない
  - Playwright は全体にインストールされている。node から `require` するときは `NODE_PATH` に `npm root -g` の値を渡す
  - プロジェクトが別の版の `@playwright/test` を指定しているときは、ブラウザをダウンロードさせず、起動時に `executablePath: '/opt/pw-browsers/chromium'` を指定する
  - 共有環境の側にある道具（`check-contrast` 等）は使えない

## この環境でできないこと

- **ブランチの削除、デフォルトブランチの変更、リポジトリの設定の変更、GitHub API での書き込み**は、環境が拒否する。ユーザに GitHub の画面で操作してもらう
- **回避しようとしない**。拒否されたら、何が拒否されたかと、ユーザが操作する場所を伝える
