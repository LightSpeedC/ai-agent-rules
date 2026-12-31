# Claude フック

Claude Code のフックを TypeScript で持つ。`~/.claude/settings.json` がこのフォルダのファイルを直接指すので、コピーは要らない。

> 📅 作成: 2026-10-03 / 更新: 2026-12-31

[README](../../../README.md)

## フック

### 1. 置き場と役割

| ファイル | 役割 | 呼び出し元イベント |
|---|---|---|
| `session-start.ts` | SessionStart の入口。動かす処理を引数に名前で並べ、並べた順に呼ぶ（`copy`・`setup`・`obsidian`・`resume`・`remote`）。結果を JSON 1 つにまとめ、`additionalContext` の最後に開始時刻の行を 1 回だけ入れる。引数が無いとき・知らない名前は ⚠️ で知らせる（計画 p261027-01） | SessionStart |
| `copy-session-jsonl.ts` | Stop の入口。会話ログを写す（処理は `jsonl-copy.ts`）。成功は表示せず、失敗だけ表示する | Stop |
| `jsonl-copy.ts` | （`copy`）会話ログ（JSONL）を、プロジェクト直下の `etc/history/jsonl/` へコピーする。コピー元は `transcript_path` と同じフォルダの全 `*.jsonl`。サイズと更新日時が同じものは飛ばす。プロジェクト直下の決め方は、環境変数の詳細仕様の `CLAUDE_PROJECT_DIR` | （入口から呼ぶ） |
| `setup-check.ts` | （`setup`）セッションを開いたとき（`startup`・`resume`・`clear`）、`~/.claude/skills` に足りない skill のリンクを張り（`tools/10_setup/link-skills.ts`）、フックの登録の不足を知らせる（`tools/10_setup/register-hooks.ts`）。`settings.json` には書かない。揃っていれば何も出さず、直っていないものは開くたびに知らせる。前からある PC では、`session-start.ts` の引数に `setup` を手で足す（課題 i261107-02、決定 514-A） | （入口から呼ぶ） |
| `obsidian-memory.ts` | （`obsidian`）Vault を同期してから、`memory/!memory.md` と `projects/!projects.md` を `additionalContext` として注入する | （入口から呼ぶ） |
| `resume-reminder.ts` | （`resume`）再開（`resume`）・compact のとき、chat 待受けと cron の張り直しを促す。フックは応答を始められないので、「次の発言を受けたら、本題の前に張り直す」と書く。手順は共通ルールの見出し名で指す（課題 i261025-01） | （入口から呼ぶ） |
| `remote-check.ts` | （`remote`）再開（`resume`）・compact で、会話の記録（`transcript_path`）の最後の応答の時刻から 12 時間を超えていれば、`git fetch` して、追跡ブランチより遅れた件数を知らせる。取り込み（rebase）はしない。fetch の失敗・追跡ブランチが無いときは ⚠️ で知らせる。git が時間切れになったときは、「確かめられなかった」と ⚠️ で知らせる（課題 i261221-02）。記録が無いとき・git の管理外では何もしない。fetch は 10 秒で打ち切り、認証の入力待ちをしない | （入口から呼ぶ） |
| `guard-bash-sed-awk.ts` | Bash のコマンドの区切りごとの先頭語が `sed`・`awk` なら deny し、理由に Edit・Read を書く。引数の中の語では止めないが、先頭語が `ssh` で、引数の中に `sed -i` (`-i.bak`・`-ni`・`--in-place` を含む) があれば deny する。ssh の `sed -i` は PowerShell ツールでも見る (手元の `sed`・`awk` を止めるのは Bash だけ)（課題 i261025-01・i261113-01） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-english-before-tool.ts` | 直前のツールの結果（無ければターンの始め）より後のテキストに、英語だけのかたまりがあれば deny し、理由に、その文を「」で引用して (長ければ先頭 80 字) 「日本語訳を本文に書いてから呼び直す」と書く。1 つ前のツールが通っていれば、そのツールの前の文も読む (フックの時点では同じ応答の文がまだ記録に無いため)。そのように前のツールのときに読めなかった英文 (経路 previous・pending) は、1 度猶予して印を付けるだけにし、次のツールでまだ訳済みが見えなければ止める。直前 (経路 parts) の英文は猶予しない。止めた英文には印を付け、2 度は止めない。英文のあとに、英語だけでないかたまりが 1 つでもあれば、引用していなくても訳済みとして通す (Stop も同じ。直前の訳が、この時点の会話ログに無いことが実測で確かめられたため。決定 445-A・446-A)。猶予の印を置けなければ、猶予せずに止める。止めるときと猶予したときは、そのときの会話ログの様子を `english-deny-log.ts` で残す。会話ログが読めなければ通す（課題 i261029-01・i261031-01・i261111-04・i261031-08） | PreToolUse |
| `check-choice-numbers.ts` | 最後の応答に書いた選択肢の番号 (`NNN-A`。コードの中は除く) が、`issue choice next` の予約 (`~/.ai-agent-tools/numbers/uuid_<uuid>_*/choices/`) にも決定 (`decisions/`) にも無ければ、1 回だけ block して振り直しを促す。2 回目は知らせるだけ。`project-uuid.txt` の無いプロジェクトでは何もしない（課題 i261111-05） | Stop |
| `check-leftover-processes.ts` | このセッションが起こした `tail`・`grep`・見張りの形の powershell (`-Wait`・`-Tail`・`while`・`Start-Sleep`) が残っていれば、1 回だけ block して止めるよう促す。`tail` は `-f`・`-F`・`--follow` 付き、`grep` は `--line-buffered` 付きだけを見張りとみなす (パイプの途中の使い捨てを拾わないため)。本体 (claude-code の claude.exe) の子孫と、コマンド行にセッション ID を含む孤児を見る。親のいない見張りのうち、このセッションの本体より後に起きたものは、「別のセッションのものかもしれない」と 1 回だけ知らせる。親子と起動時刻は、共有 CLI の `psls --json` で取る（課題 i261111-06・i261114-04・i261111-08） | Stop |
| `guard-commit-after-failed-edit.ts` | git commit の前に会話ログを読み、失敗したままの Edit・Write があれば deny し、理由にファイル名と解き方を書く。印は、失敗の後の同じファイルへの Edit・Write か Read が通れば解ける。通った commit より前の失敗は見ない。入力に作業の置き場 (`cwd`) があれば、その外のパスの失敗は数えない (worktree の子が親の checkout のパスで失敗しても止まらない)。フックが動く時点でディスクに無いパス・フォルダを指すパスの失敗も数えない (Read も Edit も通せず、印が解けずに commit が全部止まるため)。会話ログが読めなければ通す（課題 i261101-01・i261114-02・i261119-02） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-handoff-delete.ts` | 引継ぎ*.md を消す・移す・上書きする操作 (`Remove-Item`・`rm`・`del`・`git rm`・`Move-Item`・`mv`・`ren`・`>`・`Set-Content` 等。`psh -c`・`cmd /c` の中も見る) の前に、会話ログ全体の応答の本文に、そのファイルの全見出しがあるかを確かめ、無ければ deny する。見出しも復唱の行も、全角半角・強調・段・引用の違いを正規化して比べる。ファイルの更新より前の復唱は数えない。理由文に、足りない見出しを 3 件まで書く。PreToolUse の時点では、同じ応答でツールの前に書いた文が記録に無いため、復唱と削除を同じ応答に並べると止まる (止めたあとは、復唱を書いていれば、呼び直せば通る)。同じファイル・同じセッションで 3 回止めたら、4 回目は通して警告する (決定 451-B)。ファイルが無い・見出しが 0 件・会話ログが読めない・パスを解決できないときは通す。対象は、名前が 引継ぎ で始まる .md だけ (フォルダ名や名前の途中の 引継ぎ は対象外)。語は、コマンドの位置 (行頭・区切り・`-c`・`xargs` の後等) だけを見て、書き込み系 (`Set-Content`・`Out-File`・`tee`) は、書き込み先が同じ区切りの中にあるときだけ数える。止めた回数は、ファイルの更新時刻ごとに数え、復唱が通ったら消す。対象外 (数えないもの): Write・Edit ツール、追記 (`>>`・`Add-Content`・`tee -a`)、フォルダごと消す操作・`git clean`・`git stash -u`、パスが変数だけの書き方、コミットメッセージ・ヒアドキュメントの中の記述、`1>` のリダイレクト、空白を含む引用符つきの絶対パス、`cp`・`copy` の移動先、Git Bash 形式のパス (`/c/work/…`)。復唱の確かめは、見出しだけを並べても通る (本文の復唱は確かめられない)（課題 i261121-01、20260824-ai-pc-public の依頼 #2073） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-screen-capture.ts` | 画面の範囲を撮る呼び出し（`CopyFromScreen`・`GetDC(0)`・`GetWindowDC(GetDesktopWindow())`）があれば deny し、窓だけを写す書き方を理由に書く。見るのは、コマンドと、そこに出た ps1・psm1・cs の中身、スクリプト（ps1・psm1・cs・cmd・bat）への Write・Edit の中身。入力が読めなければ通す（課題 i261101-02）。例外は 1 本だけ: コマンドに出た `tools/40_test/vm-shot.ps1` は中身を検査しない（VM の画面の試験用。ユーザが用意し、専用 VM での全画面の撮影を許可した。課題 i261128-01・決定 480-A）。名前の似たものと置き場の違うもの、Write・Edit は従来どおり止める | PreToolUse（matcher `Bash\|PowerShell\|Write\|Edit`） |
| `guard-utc-in-record.ts` | 作業記録（パスに `_config/` を含む `.html`）への Write・Edit で、新しく書く分に `UTC` があり同じ行に `JST` が無ければ deny し、JST に換算して書くよう理由に書く。元からある行（Edit の old_string）は見ない。入力が読めなければ通す（課題 i261108-01） | PreToolUse（matcher `Edit\|Write`） |
| `guard-generated-md.ts` | `.md` への Write・Edit で、同じフォルダに同じ名前の `.html`（正本）があれば deny し、正本を直して html2md で作り直すよう理由に書く。`.html` が無い `.md`（手で書く Markdown）は通す。入力が読めなければ通す（課題 i261108-03） | PreToolUse（matcher `Edit\|Write`） |
| `guard-worktree-remove.ts` | 変更の残る worktree を強制で消す操作を deny する。対象は、`git worktree remove` に `-f`・`--force` が付くものと、`Remove-Item`・`rm`・`rmdir` 等で worktree のフォルダ (それを中に含むフォルダも) を直に消すもの。`git status --porcelain --untracked-files=all` が 0 行なら通す。理由文に、件数とファイル名 (先頭 10 件) を書く。変数・ループは、決まった文字列なら 1 つずつ判定する。読み取れないときも deny し、1 つずつ書くよう案内する (直に消す形は、パスか変数の元に `_wt` か `worktrees` が出るときだけ)。止めた後に、利用者本人がそのセッションの会話に「<フォルダ名> を消して」と 1 行で書いたら通す (決定 525-A)。「A」と「B」を消して、のように名前を並べた形と、前に「試験用の worktree」のような決まった説明が付いた形も通す。ほかのセッションが伝えた了承・cron・通知の文は数えない。了承の後に変更が増えたら、もう一度止める。対象外: `git clean`・`find -delete`・`robocopy /MIR`・.NET や node の API・スクリプトファイルの中の削除・`ExitWorktree` やアプリの片付けの道具・`.gitignore` で除外したファイルだけが残る worktree・本体のリポジトリごと消す操作（課題 i261230-01、file-manager の依頼 m261230-1p） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-git-add-all.ts` | Bash・PowerShell の `git add -A`・`--all`・`.` と `git commit -a`、`-- <パス>` でファイルを名指ししない `git commit` を deny し、名指しするよう理由に書く。引用符の中 (コミットメッセージ) の語は見ない（課題 i261109-01） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-bash-cd.ts` | Bash の `cd`・`pushd` を deny し、絶対パスか `git -C` を使うよう理由に書く。`cd X && git …` の形は、書き直した `git -C X …` を理由に添える。直前にも止めていれば、理由の頭に「直前にも止めた」を足す (`repeat-note.ts`)。引用符の中の語は見ない。PowerShell は見ない（課題 i261109-02 ・ i261218-01） | PreToolUse（matcher `Bash\|PowerShell`） |
| `guard-worktree-dir.ts` | 環境変数 `AI_AGENT_WORKTREE_DIR` (例 `_wt`) のあるプロジェクトで、`start_session` が置き場の外に worktree を作る (`use_worktree: true`、または省略で呼び元が worktree の中) か、`.claude/worktrees/` の下で動くとき deny し、`git worktree add` と正しい指定を示す。提案カードを始めるだけの呼び出し (`proposal_id` のみ)・題だけの offer・cloud・ssh・別のプロジェクトは通す。`hand_off_to_session`・`EnterWorktree`・`Agent` の `isolation` は対象外。課題 i261221-01、決定 i261221-01-d1 | PreToolUse（matcher `mcp__ccd_session__start_session`） |
| `stop-cron-on-halt.ts` | 発言に「止めて」「止める」「中断」「ストップ」「区切りで止」があれば、`additionalContext` に、作業全体を止める指示なら CronList で確かめて CronDelete で消す・再び張るのは再開の指示のあと・特定のものを止める指示や止めることの説明なら消さない、と差し込む。「止めてよい」「止めても構わない」等の許可の言い回しは、先に取り除いて判定する。入力が読めない・prompt が無いときは何も出さない（課題 i261103-01） | UserPromptSubmit |
| `remind-title-color.ts` | 発言を受けるたびに、`additionalContext` に、セッションのタイトルの状態の色 (🟢🔴🟡🔵) を `set_session_title` で付け替えるよう 1 行で差し込む (利用者が設定したタイトルは変えず、先頭に色、末尾に短い状況だけを足す。絵文字の直後に空白を置かない。🟠🟣🟤は、プロジェクトが決めた役割の色なので替えない)。止めない。入力が読めない・prompt が無いときは何も出さない（課題 i261114-01、決定 422-A） | UserPromptSubmit |
| `repeat-note.ts` | `repeatedRecently(kind, transcriptPath)`。同じ型を、会話ログ単位で 3 分以内にもう一度止めるかを調べ、呼んだ時刻を一時フォルダ (`CLAUDE_REPEAT_GUARD_DIR` で変える) に残す。`guard-bash-cd.ts` と `guard-generated-md.ts` が、再試行のときに理由の頭へ「直前にも止めた」を足すために使う。止める条件は変えない。会話ログの場所が無い・状態を書けないときは、再試行とみなさない（課題 i261218-01、決定 i261105-01-d14） | （各フックから呼ぶ） |
| `remind-choice-number.ts` | 発言を受けるたびに、`additionalContext` に、`issue choice next` で予約した選択肢の番号の最大 (予約が無ければ、決定に出てくる番号の最大。旧い連番は予約があれば数えない) を、`issue choice next` で取るよう添えて差し込む。番号は予約しない。`project-uuid.txt` が無いプロジェクト・cwd や prompt が無いとき・入力が読めないときは何も出さない。`settings.json` の UserPromptSubmit に登録する（課題 i261218-02、決定 i261105-01-d15） | UserPromptSubmit |
| `sync-obsidian-vault.ts` | Obsidian Vault の日誌の追記を促し、`safe-push` で同期する。日誌の最後の追記から 6 時間以上空いていれば、1 回だけ追記を促す（課題 i261018-01）。同期の前に、残った `.git/index.lock` を `stale-lock.ts` で調べ、調べた回は同期せずに、結果を知らせて次の応答に任せる。引数は同期を待つ秒数で、省くと 25 秒（課題 i261227-03） | Stop |
| `stale-lock.ts` | Vault に残った `.git/index.lock` を消す。消すのは、10 分より古く、0 バイトで、ロックより前に始まった git が動いていないときだけ。git の開始時刻は、共有 CLI の `psls --json` で取り、取れなければ消さない。取り込みの途中の状態（`.git/rebase-merge`・`.git/rebase-apply`）が残っているときも消さず、⚠️ で知らせる。ロックだけを消すと、次の同期の後始末で、書いたノートが作業フォルダから消えることがある。このときは、手で直す前に、書いたノートを Vault の外へ控える。`git rebase --abort` は、commit していない変更も消す。`safe-push` の取り込みが途中で止まった印（`.git/safe-push-pull.json`）が残っているときも消さず、ファイル・印・ロックに触らずに ai-agent-tools へ知らせるよう、⚠️ で伝える。消した日時は、Vault の `.git/index-lock-removed.log` に残す。同期のプロセスが子孫ごと強制終了されると、このロックが残る（課題 i261227-03） | （sync-obsidian-vault.ts から呼ぶ） |
| `require-japanese.ts` | 最後の応答が英語だけなら、日本語で書き直させる。書き直させるのは 1 回まで | Stop |
| `handoff-reminder.ts` | 会話の記録が 50 MB 以上になったら、引継ぎの提案を 1 回だけ促す（課題 i261103-02） | Stop |
| `japanese-check.ts` | 英語の判定 `isEnglishOnly`。コードブロック・コードスパン・URL・パスを除き、英字が 20 字以上で、日本語の字の数が英語の語の数より少なければ英語とみなす（課題 i261031-01）。`require-japanese.ts`（Stop）と `guard-english-before-tool.ts` が使う。`quoteEnglish` は、英語だけのかたまりを「」で囲んで並べ、止めるときの理由に添える (Stop も PreToolUse も。課題 i261111-04) | （各フックから呼ぶ） |
| `vault.ts` | Obsidian Vault の場所・プロジェクトの名前・`safe-push` の呼び出しと、失敗の文 | （各フックから呼ぶ） |
| `jst.ts` | JST の日時の書式 | （各フックから呼ぶ） |
| `english-deny-log.ts` | `guard-english-before-tool.ts` が英文で止めるとき、止めた時点の様子を 1 回 1 ファイルで `etc/english-deny-logs/` (Git 管理外。`CLAUDE_ENGLISH_LOG_DIR` で差し替え) に残す。時刻 (JST)・`tool_use_id`・会話ログの総行数・読んだ文と経路 (previous・pending・parts)・止めた英文・会話ログの末尾 20 行 (テキストは 4000 字まで。cwd や結果の中身は入れない)。新しい 50 件だけ残す。「訳を書いた直後に前の英文で止まる」原因 (止めた時点で訳がログに無かったか) を確かめるための記録で、残せなくても止める動きは変えない（決定 441-A、課題 i261031-08） | （guard-english-before-tool.ts から呼ぶ） |
| `convert-after-write.ts` | Write で書いた ps1・html・cmd・bat を、`convert-encoding` で文字コードと改行を揃える（ps1 → ps1、html → html、cmd・bat → cmd）。成功は無表示、失敗は ❌ で書き換えなしを知らせる（依頼 #1672） | PostToolUse（matcher `Write`） |

標準モジュール（`node:fs`・`node:path`）だけで書いてある。`node` でも `bun run` でも同じファイルが動き、切り替え用のラッパーは持たない。

#### 結果の表示

フックの結果は、標準出力の JSON の `systemMessage` でユーザーに見せる（モデルへは渡らない）。SessionStart は結果を常に表示し、Stop は失敗したときだけ表示する（Stop は応答のたびに走るため）。失敗してもセッションは止めず、終了コードは常に 0。

表示の先頭には、絵文字に続けて、日付（月/日）と時刻（時:分、JST）が付く。いつの結果かが画面だけで分かる（例: `✅10/04 00:50 Obsidian メモリを注入した`）。下の表は、日時を除いた文言を示している。

| 場面 | 表示 |
|---|---|
| メモリの注入に成功 | ✅ Obsidian メモリを注入した |
| メモリを渡した（再開のみ。同じ内容が会話にあれば取り込まれない） | ✅ Obsidian メモリを渡した（再開では、会話にあれば取り込まれない） |
| 環境変数が未設定 | ⬜ Obsidian メモリ: 環境変数が未設定のため注入なし |
| `memory/!memory.md` が無い | ⬜ Obsidian メモリ: !memory.md が無いため注入なし |
| メモリの読み込みに失敗 | ❌ Obsidian メモリの読み込みに失敗した: <理由> |
| 会話ログのコピーに成功（SessionStart のみ） | ✅ 会話ログを N 件コピーした |
| コピーに失敗 | ❌ 会話ログのコピーに失敗した: <理由> |
| 12 時間を超える再開で、リモートより遅れていない | ✅ リモートより遅れていない（fetch 済み） |
| 12 時間を超える再開で、リモートより遅れている | 🔄 リモートより N 件遅れ（取り込みは未実施。共通ルール「リモートより遅れていたら取り込む」） |
| fetch に失敗 | ⚠️ リモートの fetch に失敗した（遅れは確かめていない）: <理由> |
| 追跡ブランチが無い | ⚠️ 追跡ブランチが無いため、リモートとの遅れを数えていない |

失敗の理由に出るパスは、ホームを `~` に置き換える。

再開（`--continue` / `--resume`）では、`additionalContext` が会話にある分と同じだと、Claude Code が捨てる（重複排除。anthropics/claude-code の issue 96698）。そのため `session-start.ts` は、毎回違う開始時刻の行（`セッション開始: 2026/10/04 00:30:12.345 JST（写し先=git）（source=resume）` の形）を、`additionalContext` の最後に 1 回だけ入れる。Stop には付けない。

### 2. 設定

#### 環境変数

フックが読む環境変数 (`AI_AGENT_OBSIDIAN_VAULT` ・ `CLAUDE_PROJECT_DIR`) は、詳細仕様 [環境変数](../../../notes/50_spec/環境変数.md) に書いてある。

#### settings.json の書き方

`~/.claude/settings.json` の `hooks` から、このフォルダのファイルを直接呼ぶ。パスはその環境でのこのリポジトリの置き場にする。

```json
"command": "node \"W:/ai-agent-rules/tools/80_ops/claude-hooks/session-start.ts\" copy setup obsidian resume remote"
```

SessionStart は、この 1 行だけにする。Obsidian を使わない PC では `obsidian` を外すなど、構成の違いは引数だけで変える。待ち時間の上限（`timeout`）は 45 秒にする（Vault の同期に最大 25 秒、`remote` の fetch に最大 10 秒かかるため）。

Stop の `sync-obsidian-vault.ts` は、引数を `50`（同期を待つ秒数）、`timeout` を 60 秒にする。2 つは一緒に変え、待ちは `timeout` より 10 秒ほど短くする。登録済みの PC では、`command` の末尾に ` 50` を足し、`timeout` を 60 に、手で直す（`register-hooks.ts --apply` は、既にある登録を変えない）。待ちの途中でフックの上限が来ると、同期が子孫ごと強制終了され、`.git/index.lock` が残る（課題 i261227-03）。

登録すべきフックの一覧は `tools/10_setup/claude-hooks.json`。`node tools/10_setup/register-hooks.ts` で、足りない登録を見られる。`--apply` を付けると、足りない分だけを足す（既にある登録は変えない）。書く前の設定は、同じフォルダに控える。控えには API キーも入るので、要らなくなったら消す。フックを足したら、一覧とこの表の両方に書く（食い違うと試験が落ちる）。

Node は、`.ts` を直接実行できる版（v22.18.0 以降、または v23.6.0 以降）が要る。手元の v26.10.0 では実測で動いた。

### 3. テスト

テストは `tests/claude-hooks.test.ts`。本番の `~/.claude` や Vault には触れず、`tmp/` の下だけで動く。`tools/40_test/run-tests.cmd` が、node と bun の両方で全件を実行する。

試験のファイルは、最初の import で `tools/40_test/sandbox.ts` を読む。フックの置き場の環境変数を `tmp/test-sandbox/` の下へ向けるので、渡し忘れても本物に書かない。フックに置き場の環境変数を足したら、`sandbox.ts` の一覧にも足す（忘れると `tests/sandbox.test.ts` が落ちる）。`run-tests.cmd` は、試験の前後で本物の `settings.json`・skills・会話ログの写しも比べ、変わっていたら不合格にする。

[README](../../../README.md)
