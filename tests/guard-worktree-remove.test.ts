import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { judge } from '../tools/80_ops/claude-hooks/guard-worktree-remove.ts';

// 課題 i261230-01: 変更の残る worktree の強制削除を、PreToolUse で止めるフック (file-manager の依頼 m261230-1p)。
// 子セッションが、要らないと自分で判断して git worktree remove --force で変更を消し、報告は消した後だった。
// 決定 525-A (止めた後に利用者本人が書いた了承だけで通す)・526-A (フォルダを直に消す形も止める)。
// フックは消す前に判定するだけなので、試験はコマンドの文字列を渡し、実際には何も消さない
const root = resolve(import.meta.dirname, '..');
const hook = join(root, 'tools/80_ops/claude-hooks/guard-worktree-remove.ts');
const slash = (p: string): string => p.replace(/\\/g, '/');

let work = '';
let repo = '';
let seq = 0;

function git(cwd: string, ...args: string[]): void {
	const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=ai', '-c', 'user.email=ai@example.com', ...args], { cwd, encoding: 'utf8' });
	assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

before(() => {
	mkdirSync(join(root, 'tmp'), { recursive: true });
	// 日本語と空白を含むパスでも動くことを、全部の試験で見る
	work = slash(mkdtempSync(join(root, 'tmp/guard worktree 試験-')));
	repo = `${work}/repo`;
	mkdirSync(repo);
	git(repo, 'init', '-q', '-b', 'develop');
	writeFileSync(`${repo}/a.txt`, 'a\n');
	git(repo, 'add', 'a.txt');
	git(repo, 'commit', '-q', '-m', 'first');
	for (const name of ['clean', 'dirty', 'dirty2', 'edited']) git(repo, 'worktree', 'add', '-q', '-b', name, `_wt/${name}`);
	writeFileSync(`${repo}/_wt/dirty/new.txt`, 'x');
	mkdirSync(`${repo}/_wt/dirty/target`);
	writeFileSync(`${repo}/_wt/dirty2/new2.txt`, 'x');
	writeFileSync(`${repo}/_wt/edited/a.txt`, 'changed\n');
	mkdirSync(`${repo}/edited`);
	mkdirSync(`${work}/plain`);
	writeFileSync(`${work}/plain/x.txt`, 'x');
});

after(() => {
	rmSync(work, { recursive: true, force: true });
});

type Run = { denied: boolean; reason: string };

function run(command: string, o: { tool?: string; cwd?: string; transcript?: string; scanLimit?: number } = {}): Run {
	// 判定を直に呼ぶ (プロセスを毎回起こすと 90 秒かかる)。例外はそのまま試験の失敗になる。プロセスとしての動きは、下の「フックとして動かす」で見る
	const reason = judge({ tool_name: o.tool ?? 'Bash', tool_input: { command }, cwd: o.cwd ?? repo, transcript_path: o.transcript }, o.scanLimit);
	return { denied: reason !== null, reason: reason ?? '' };
}

describe('変更の残る worktree の強制削除を止める', () => {
	const cases: [string, string, string?][] = [
		['--force が前', 'git worktree remove --force _wt/dirty'],
		['-f が後ろ', 'git worktree remove _wt/dirty -f'],
		['-ff', 'git worktree remove -ff _wt/dirty'],
		['--force の省略形', 'git worktree remove --forc _wt/dirty'],
		['末尾の名前だけ', 'git worktree remove -f dirty'],
		['間にオプション', 'git -c core.quotepath=false --no-pager worktree remove --force _wt/dirty'],
		['&& の後', 'git status && git worktree remove -f _wt/dirty'],
		['行の継続 (Bash)', 'git worktree remove \\\n  --force _wt/dirty'],
		['行の継続 (PowerShell)', 'git worktree remove `\n  --force _wt/dirty', 'PowerShell'],
		['then の後', 'if true; then git worktree remove -f _wt/dirty; fi'],
		['timeout の後', 'timeout 10 git worktree remove -f _wt/dirty'],
		['変数で受ける', '$r = git worktree remove -f _wt/dirty', 'PowerShell'],
		['PowerShell の \\ 区切り', 'git worktree remove -f "_wt\\dirty\\"', 'PowerShell'],
		['psh -c の中', 'psh -c "git worktree remove -f _wt/dirty"'],
		['bash -c の中', "bash -c 'git worktree remove -f _wt/dirty'"],
		['cd の後', 'cd _wt && git worktree remove -f dirty'],
		['変更済みだけ', 'git worktree remove -f _wt/edited'],
		['popd の後', 'pushd /tmp; ls; popd; git worktree remove -f _wt/dirty'],
		['サブシェルの後', '(cd /tmp && ls); git worktree remove -f _wt/dirty'],
		['サブシェルの中', '(cd _wt && git worktree remove -f dirty)'],
		['同じ名前のふつうのフォルダがある (git は一覧の末尾の一致を先に見る)', 'git worktree remove -f edited'],
		['決まった名前を回す (Bash)', 'r=_wt; for w in clean dirty; do git worktree remove --force $r/$w && echo $w; done'],
		['決まった名前を回す (PowerShell)', "foreach ($w in 'clean','dirty') { git worktree remove --force _wt/$w }", 'PowerShell'],
		['2>&1 つき', 'git worktree remove -f _wt/dirty 2>&1'],
	];
	for (const [name, command, tool] of cases) test(name, () => assert.equal(run(command, { tool }).denied, true));

	test('-C と絶対パス (日本語と空白)', () => {
		assert.equal(run(`git -C "${repo}" worktree remove --force "${repo}/_wt/dirty"`, { cwd: work }).denied, true);
		assert.equal(run(`git -C "${repo}" worktree remove --force _wt/dirty`, { cwd: work }).denied, true);
	});
	test('理由に、件数・ファイル名・報告すること・打ってもらう文がある', () => {
		const { reason } = run('git worktree remove -f _wt/dirty');
		for (const s of ['1 件', 'new.txt', '利用者へ報告', 'dirty を消して']) assert.ok(reason.includes(s), `${s} が無い: ${reason}`);
	});
	test('未追跡を出さない設定でも、未追跡を数える', () => {
		git(repo, 'config', 'status.showUntrackedFiles', 'no');
		try {
			assert.equal(run('git worktree remove -f _wt/dirty').denied, true);
		} finally {
			git(repo, 'config', '--unset', 'status.showUntrackedFiles');
		}
	});
});

describe('フォルダを直に消す形を止める (526-A)', () => {
	const cases: [string, string, string?][] = [
		['rm -rf', 'rm -rf _wt/dirty'],
		['rm -rf の末尾が *', 'rm -rf _wt/dirty/*'],
		['Remove-Item', 'Remove-Item -LiteralPath "_wt/dirty" -Recurse -Force', 'PowerShell'],
		['Remove-Item の末尾が \\*', 'Remove-Item _wt\\dirty\\* -Recurse -Force', 'PowerShell'],
		['Remove-Item のカンマ区切り', 'Remove-Item _wt/clean,_wt/dirty -Recurse', 'PowerShell'],
		['ri', 'ri _wt/dirty -r -fo', 'PowerShell'],
		['cmd /c rmdir', 'cmd /c rmdir /s /q _wt\\dirty', 'PowerShell'],
		['_wt ごと', 'rm -rf _wt'],
		['_wt の中を * で全部', 'rm -rf _wt/*'],
		['if の中', 'if (Test-Path _wt/dirty) { Remove-Item _wt/dirty -Recurse }', 'PowerShell'],
		['cmd /c の cd /d', `cmd /c "cd /d _wt && rmdir /s /q dirty"`, 'PowerShell'],
		['Git Bash の cmd //c', 'cmd //c rmdir /s /q _wt\\\\dirty'],
		['-Path:値', 'Remove-Item -Path:_wt/dirty -Recurse', 'PowerShell'],
		['ls | xargs -r rm -rf', 'ls -d _wt/* | xargs -r rm -rf'],
		['find -exec rm -rf', 'find _wt -maxdepth 1 -exec rm -rf {} +'],
		['Where-Object で絞って渡す', "Get-ChildItem _wt | Where-Object { $_.Name -like 'd*' } | Remove-Item -Recurse -Force", 'PowerShell'],
		['{a,b} の展開', 'rm -rf _wt/{clean,dirty}'],
		['変数に入れてから消す', "$p = '_wt/dirty'; Remove-Item $p -Recurse -Force", 'PowerShell'],
		['変数に入れてから消す (= の前後に空白なし)', "$p='_wt/dirty'; Remove-Item $p -Recurse -Force", 'PowerShell'],
		['置き場を変数に入れる (PowerShell)', "$wt = '_wt'; Remove-Item \"$wt/dirty\" -Recurse -Force", 'PowerShell'],
		['置き場を変数に入れる (Bash)', 'W=_wt; rm -rf "$W/dirty"'],
		['for で直に消す', 'for d in _wt/*; do rm -rf "$d"; done'],
		['決まったパスを $_ で消す', "'_wt/clean','_wt/dirty' | ForEach-Object { Remove-Item -LiteralPath $_ -Recurse -Force }", 'PowerShell'],
		['export で入れた置き場', 'export W=_wt; rm -rf "$W/dirty"'],
		['local で入れたパス', 'local d=_wt/dirty; rm -rf "$d"'],
		['外で入れた変数を、かっこの中で消す', "$p = '_wt/dirty'; if ($ok) { Remove-Item $p -Recurse }", 'PowerShell'],
		['| の後で改行 (PowerShell)', 'Get-ChildItem _wt |\n  Remove-Item -Recurse -Force', 'PowerShell'],
		['| の後で改行 (Bash)', 'ls -d _wt/* |\n  xargs rm -rf'],
		['かっこで包んで渡す', '(Get-ChildItem _wt) | Remove-Item -Recurse -Force', 'PowerShell'],
		['文字列を渡す', "'_wt/dirty' | Remove-Item -Recurse -Force", 'PowerShell'],
		['find -name で worktree の名前に当たる', "find _wt -name 'd*' -exec rm -rf {} +"],
		['パイプで渡す', 'Get-ChildItem _wt | Remove-Item -Recurse -Force', 'PowerShell'],
	];
	for (const [name, command, tool] of cases) test(name, () => assert.equal(run(command, { tool }).denied, true));

	test('Git Bash の /c/ の形', { skip: process.platform !== 'win32' }, () => {
		assert.equal(run(`rm -rf "/${repo[0].toLowerCase()}${repo.slice(2)}/_wt/dirty"`).denied, true);
	});
});

describe('読み取れないパス', () => {
	const denied: [string, string, string?][] = [
		['変数', 'for d in $(cat list.txt); do git worktree remove --force "$d"; done'],
		['git に * を回す', 'for d in _wt/*; do git worktree remove --force "$d"; done'],
		['$( )', 'git worktree remove -f $(cat list.txt)'],
		['xargs', 'cat list.txt | xargs git worktree remove --force'],
		['PowerShell の変数', 'git worktree remove --force $p', 'PowerShell'],
		['ForEach-Object で直に消す', 'Get-ChildItem _wt | ForEach-Object { Remove-Item $_.FullName -Recurse -Force }', 'PowerShell'],
		['foreach で直に消す', 'foreach ($d in Get-ChildItem _wt) { Remove-Item $d -Recurse -Force }', 'PowerShell'],
		['foreach( に空白が無い', 'foreach($d in Get-ChildItem _wt) { Remove-Item $d -Recurse -Force }', 'PowerShell'],
		['while read で直に消す', 'ls -d _wt/* | while read -r d; do rm -rf "$d"; done'],
		['変数の一覧をパイプで渡す', '$dirs = Get-ChildItem _wt; $dirs | Remove-Item -Recurse -Force', 'PowerShell'],
		['Join-Path', "Remove-Item (Join-Path $repo '_wt/dirty') -Recurse -Force", 'PowerShell'],
		['@( )', "Remove-Item -Path @('_wt/dirty') -Recurse", 'PowerShell'],
		['$(pwd)', 'rm -rf $(pwd)/_wt/dirty'],
		['_wt と変数の直の削除', 'rm -rf "_wt/$name"'],
	];
	for (const [name, command, tool] of denied) test(`${name} は止め、1 つずつ書くよう案内する`, () => {
		const r = run(command, { tool });
		assert.equal(r.denied, true);
		assert.match(r.reason, /1 つずつ/);
	});
	test('worktree と関係の無い rm $x は通す', () => assert.equal(run('rm -rf "$tmp"').denied, false));
	test('別の文に _wt が出るだけの rm $x は通す', () => assert.equal(run('rm -rf "$tmp"; ls _wt').denied, false));
});

describe('止めないもの', () => {
	const cases: [string, string, string?][] = [
		['変更 0 件の強制削除', 'git worktree remove --force _wt/clean'],
		['変更 0 件の rm -rf', 'rm -rf _wt/clean'],
		['強制なし (git が断る)', 'git worktree remove _wt/dirty'],
		['worktree の中の target', 'rm -rf _wt/dirty/target'],
		['worktree の中の target をパイプで', 'Get-ChildItem _wt/dirty/target | Remove-Item -Recurse', 'PowerShell'],
		['find | xargs rm (一部だけ)', "find _wt/dirty -name '*.pyc' | xargs rm"],
		['-Filter で絞った一部だけ', 'Get-ChildItem _wt/dirty -Recurse -Filter *.tmp | Remove-Item', 'PowerShell'],
		['決まった target を foreach で', "foreach($t in '_wt/dirty/target','_wt/clean/target'){ if (Test-Path $t) { Remove-Item -LiteralPath $t -Recurse } }", 'PowerShell'],
		['決まった target を @( ) の foreach で', "foreach ($t in @('_wt/dirty/target')) { Remove-Item $t -Recurse }", 'PowerShell'],
		['決まった target を $_ で', "'_wt/dirty/target','_wt/clean/target' | ForEach-Object { Remove-Item -LiteralPath $_ -Recurse -Force }", 'PowerShell'],
		['worktree の中のファイルを、置き場と名前の変数で', 'w=_wt/dirty; for f in a b; do rm -f $w/tmp/$f.rs; done'],
		['変更の無い worktree を回す', 'for w in clean none; do git worktree remove --force _wt/$w; done'],
		['ループで target だけ', 'for d in _wt/*; do rm -rf "$d/target"; done'],
		['{a,b} の展開 (どちらも変更なし)', 'rm -rf _wt/{clean,none}'],
		['生成物だけを find で消す', 'find _wt -name node_modules -type d -exec rm -rf {} +'],
		['生成物だけを Where-Object で消す', "Get-ChildItem _wt -Recurse -Directory | Where-Object { $_.Name -eq 'node_modules' } | Remove-Item -Recurse -Force", 'PowerShell'],
		['-Filter と -Force', 'Get-ChildItem _wt -Recurse -Filter *.tmp | Remove-Item -Force', 'PowerShell'],
		['同じかっこの中に _wt が出るだけの $tmp', 'if ($ok) { git -C _wt/clean log -1; Remove-Item $tmp }', 'PowerShell'],
		['worktree を回すループの中の、関係の無い変数', 'for d in _wt/*; do git -C "$d" log -1 > "$t"; rm -f "$t"; done'],
		['コミットメッセージの中の記述', 'git commit -m "git worktree remove --force _wt/dirty を止める" -- a.txt'],
		['ヒアドキュメントの中の記述', "cat > note.md <<'EOF'\ngit worktree remove --force _wt/dirty\nEOF"],
		['コメントの中の記述', '# git worktree remove --force _wt/dirty\ngit status'],
		['echo の引数', 'echo git worktree remove --force _wt/dirty'],
		['worktree の一覧', 'git worktree list'],
		['無い worktree', 'git worktree remove -f _wt/none'],
	];
	for (const [name, command, tool] of cases) test(name, () => assert.equal(run(command, { tool }).denied, false));

	test('worktree でないフォルダ', () => assert.equal(run('rm -rf plain', { cwd: work }).denied, false));
	test('本体のリポジトリごと消す (試験の使い捨て)', () => assert.equal(run('rm -rf repo', { cwd: work }).denied, false));
	test('中が多くて見きれなければ、_wt が出なくても止める', () => {
		const r = run('rm -rf plain', { cwd: work, scanLimit: 0 });
		assert.equal(r.denied, true);
		assert.match(r.reason, /見きれない/);
	});
	test('submodule (.git はファイルだが worktree ではない)', () => {
		mkdirSync(`${work}/sub`);
		writeFileSync(`${work}/sub/.git`, 'gitdir: ../repo/.git/modules/sub\n');
		assert.equal(run('rm -rf sub', { cwd: work }).denied, false);
	});
	test('ほかのツール', () => assert.equal(run('rm -rf _wt/dirty', { tool: 'Read' }).denied, false));

});

describe('フックとして動かす (標準入力と標準出力)', () => {
	const spawnHook = (input: string) => spawnSync('node', [hook], { input, timeout: 30000, encoding: 'utf8' });
	const call = (command: string): string => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: repo });
	test('止めるときは deny と理由を出す', () => {
		const r = spawnHook(call('git worktree remove -f _wt/dirty'));
		assert.equal(r.status, 0);
		const out = JSON.parse(r.stdout).hookSpecificOutput;
		assert.equal(out.permissionDecision, 'deny');
		assert.ok(out.permissionDecisionReason.includes('new.txt'));
	});
	test('通すとき・壊れた入力では、何も出さない', () => {
		for (const input of [call('git worktree remove -f _wt/clean'), '{']) {
			const r = spawnHook(input);
			assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
		}
	});
});

// 会話の記録は、実際の形 (origin.kind・queued_command) に合わせる
type Line = Record<string, unknown>;
const human = (text: string): Line => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text }] } });
const queued = (text: string, kind = 'human'): Line => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: text, origin: { kind } } });
const other = (text: string, extra: Line): Line => ({ type: 'user', message: { role: 'user', content: text }, ...extra });
const blocked = (reason: string): Line => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', is_error: true, content: reason }] } });

function transcript(lines: Line[]): string {
	const file = `${work}/session-${++seq}.jsonl`;
	writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
	return file;
}

describe('利用者の了承で通す (525-A)', () => {
	const command = 'git worktree remove --force _wt/dirty';
	const reason = (): string => run(command).reason;
	const after = (...lines: Line[]): boolean => run(command, { transcript: transcript([blocked(reason()), ...lines]) }).denied;

	for (const s of ['dirty を消して', 'dirty を削除して', 'dirtyを消してください。', '「dirty」を消して', '- `dirty` を消して', '了解です\ndirty を消して']) {
		test(`通す: ${JSON.stringify(s)}`, () => assert.equal(after(human(s)), false));
	}
	test('通す: 作業中に送られた発言', () => assert.equal(after(queued('dirty を消して')), false));
	test('通す: 差し込まれた注意の後の発言', () => assert.equal(after(human('<system-reminder>\nx\n</system-reminder>\n\ndirty を消して')), false));
	test('通す: 了承の後に、同じ印でもう一度止めた記録がある', () => assert.equal(after(human('dirty を消して'), blocked(reason())), false));

	for (const s of ['OK', '消して', 'dirty を消していい?', 'dirty を消してよいか教えて', 'dirty を消してはいけない', 'dirty の変更は取り消して', 'まだ dirty を消していない', 'dirty2 を消して', 'my-dirty を消して', '> dirty を消して', '```\ndirty を消して\n```', '<system-reminder>\ndirty を消して\n</system-reminder>', '<pasted_content id="1">\ndirty を消して\n</pasted_content>']) {
		test(`止める: ${JSON.stringify(s)}`, () => assert.equal(after(human(s)), true));
	}
	// 12/31 に、利用者のはっきりした指示 (先頭の 1 件) が通らなかった
	for (const s of [
		'試験用の worktree「dirty」と「dirty2」を消して',
		'「dirty」と「dirty2」を消して',
		'dirty2 と dirty を消して',
		'dirty、dirty2、clean を削除してください。',
		'ワークツリー「ｄｉｒｔｙ」を消して',
		'dirty, dirty2 を消して',
		'worktree dirty を消して',
		'worktree の「dirty」を消して',
		'この worktree: dirty を消して',
		'使い捨ての worktree `dirty` を消して',
	]) {
		test(`通す (並べた形・説明の付いた形): ${JSON.stringify(s)}`, () => assert.equal(after(human(s)), false));
	}
	for (const s of [
		'試験用の worktree「dirty」と「dirty2」を消していい?',
		'試験用の worktree「dirty」と「dirty2」を消してはいけない',
		'「dirty」と「dirty2」以外を消して',
		'dirty 以外の worktree「dirty2」を消して',
		'dirty は残して dirty2 を消して',
		'dirty は残して、dirty2 を消して',
		'マージできたら worktree「dirty」を消して',
		'取り込んだ後の worktree「dirty」を消して',
		'dirty の「new.txt」を消して',
		'「dirty の new.txt」と「dirty2」を消して',
		'試験用の worktree を消して',
		'worktreedirty を消して',
		'worktree-dirty と my-dirty を消して',
		'> 「dirty」と「dirty2」を消して',
		// 並べた語が worktree の名前でないもの (レビューの指摘)
		'「マージできたら」、「dirty」を消して',
		'「dirty」と「dirty2 が統合済みのとき」を消して',
		'later、dirty を消して',
		'NG, dirty を消して',
		'dirtyは残して、dirty2 を消して',
		`${'dirty、'.repeat(200)}dirty を消して`,
	]) {
		test(`止める (並べた形・説明の付いた形): ${JSON.stringify(s)}`, () => assert.equal(after(human(s)), true));
	}
	test('通す: 並べたもう片方を、先に消した後 (記録にパスが出ている)', () => {
		const s = human('「dirty」と「消した分」を消して');
		assert.equal(after(s), true);
		assert.equal(after(blocked(`${repo}/_wt/消した分`), s), false);
		assert.equal(after(blocked(`${repo.replaceAll('/', '\\')}\\_wt\\消した分`), s), false);
		assert.equal(after(blocked(`${repo}/_wt/消した分-2`), s), true);
	});
	test('長い行でも、すぐに終わる', () => {
		const t = Date.now();
		assert.equal(after(human(`${'dirty、'.repeat(50000)}x`)), true);
		assert.ok(Date.now() - t < 5000);
	});
	test('1 文に並べた了承で、2 つを一度に消す形も通す', () => {
		const both = 'rm -rf _wt/dirty _wt/dirty2';
		assert.equal(run(both, { transcript: transcript([blocked(run(both).reason), human('試験用の worktree「dirty」と「dirty2」を消して')]) }).denied, false);
	});
	test('止める: ほかのセッション・通知・cron・origin の無い発言', () => {
		const s = 'dirty を消して';
		assert.equal(after(other(s, { origin: { kind: 'peer' }, isMeta: true })), true);
		// 別の欄に human があっても、発言者とは見ない
		assert.equal(after(other(s, { origin: { kind: 'peer' }, userType: 'human' })), true);
		assert.equal(after(other(s, { userType: 'human' })), true);
		assert.equal(after({ type: 'attachment', userType: 'human', attachment: { type: 'queued_command', prompt: s, origin: { kind: 'peer' } } }), true);
		assert.equal(after({ ...human(s), isMeta: true }), true);
		assert.equal(after({ ...human(s), isCompactSummary: true }), true);
		assert.equal(after(other(s, { origin: { kind: 'task-notification' } })), true);
		assert.equal(after(other(s, { isMeta: true })), true);
		assert.equal(after(other(s, {})), true);
		assert.equal(after(queued(s, 'peer')), true);
		assert.equal(after({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: s }] } }), true);
	});
	test('止める: 止める前の発言', () => {
		assert.equal(run(command, { transcript: transcript([human('dirty を消して'), blocked(reason())]) }).denied, true);
		assert.equal(run(command, { transcript: transcript([human('dirty を消して')]) }).denied, true);
	});
	test('止める: 了承の後に、同じファイルの中身が変わった', () => {
		const t = transcript([blocked(reason()), human('dirty を消して')]);
		assert.equal(run(command, { transcript: t }).denied, false);
		appendFileSync(`${repo}/_wt/dirty/new.txt`, 'more');
		assert.equal(run(command, { transcript: t }).denied, true);
	});
	test('git status が失敗したら止め、了承でも通さない', () => {
		const dir = `${work}/broken`;
		mkdirSync(dir, { recursive: true });
		writeFileSync(`${dir}/.git`, 'gitdir: ../none/.git/worktrees/broken\n');
		const first = run('rm -rf broken', { cwd: work });
		assert.equal(first.denied, true);
		assert.match(first.reason, /確かめられません/);
		assert.equal(run('rm -rf broken', { cwd: work, transcript: transcript([blocked(first.reason), human('broken を消して')]) }).denied, true);
	});
	test('2 つのうち 1 つだけの了承では、残りを止める', () => {
		const both = 'rm -rf _wt/dirty _wt/dirty2';
		const first = run(both).reason;
		assert.ok(first.includes('dirty を消して') && first.includes('dirty2 を消して'));
		const r = run(both, { transcript: transcript([blocked(first), human('dirty を消して')]) });
		assert.equal(r.denied, true);
		assert.ok(!r.reason.includes('new.txt') && r.reason.includes('new2.txt'), r.reason);
		assert.equal(run(both, { transcript: transcript([blocked(first), human('dirty を消して\ndirty2 を消して')]) }).denied, false);
	});
});
