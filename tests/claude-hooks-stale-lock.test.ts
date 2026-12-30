import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { clearStaleIndexLock, gitStarts } from '../tools/80_ops/claude-hooks/stale-lock.ts';

// 課題 i261227-03: 同期のプロセスが子孫ごと強制終了されると、git add の途中の 0 バイトの .git/index.lock が残り、以後の同期が全部失敗する。
// 10 分より古く、0 バイトで、持ち主になりうる git が動いていないときだけ消す。どれか 1 つでも外れたら消さない
const root = resolve(import.meta.dirname, '..');
const syncHook = join(root, 'tools/80_ops/claude-hooks/sync-obsidian-vault.ts');
const MINUTE = 60 * 1000;
const slow = { timeout: 60000 };

let work = '';
let fakeBin = '';

before(() => {
	mkdirSync(join(root, 'tmp'), { recursive: true });
	work = mkdtempSync(join(root, 'tmp/stale-lock-test-'));
	// 本物の safe-push は GitHub へ push する。psls は PC の全プロセスを見る。どちらも偽物に替える
	fakeBin = join(work, 'fake-bin');
	mkdirSync(fakeBin, { recursive: true });
	writeFileSync(join(fakeBin, 'safe-push.cmd'), '@echo off\r\necho %*>>"%FAKE_SAFE_PUSH_LOG%"\r\nexit /b 0\r\n');
	writeFileSync(join(fakeBin, 'psls.cmd'), '@echo off\r\nif not defined FAKE_PSLS exit /b 1\r\necho %FAKE_PSLS%\r\nexit /b 0\r\n');
	writeFileSync(join(fakeBin, 'safe-push'), '#!/bin/sh\necho "$*" >> "$FAKE_SAFE_PUSH_LOG"\n');
	writeFileSync(join(fakeBin, 'psls'), '#!/bin/sh\n[ -n "$FAKE_PSLS" ] || exit 1\nprintf "%s\\n" "$FAKE_PSLS"\n');
	for (const name of ['safe-push', 'psls']) chmodSync(join(fakeBin, name), 0o755);
});

after(() => {
	rmSync(work, { recursive: true, force: true });
});

// 日誌を書いたばかりの Vault。age を渡すと、その長さだけ前の index.lock を置く
function makeVault(name: string, age: number | null, content = ''): { vault: string; lock: string; log: string } {
	const vault = join(work, name);
	mkdirSync(join(vault, 'daily'), { recursive: true });
	mkdirSync(join(vault, '.git'), { recursive: true });
	writeFileSync(join(vault, 'daily/2026-12-27.md'), '# 2026-12-27\n');
	const lock = join(vault, '.git', 'index.lock');
	if (age !== null) {
		writeFileSync(lock, content);
		const at = new Date(Date.now() - age);
		utimesSync(lock, at, at);
	}
	return { vault, lock, log: join(vault, '.git', 'index-lock-removed.log') };
}

const none = () => [];

describe('clearStaleIndexLock (残った index.lock を消す条件)', () => {
	test('10 分より古く、0 バイトで、git が動いていなければ消し、日時をログに残す', () => {
		const { vault, lock, log } = makeVault('old', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, none);
		assert.equal(r?.removed, true);
		assert.equal(existsSync(lock), false);
		assert.match(r?.message ?? '', /index\.lock/);
		assert.match(readFileSync(log, 'utf8'), /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} .*\n$/);
	});

	test('2 回目に消したときは、ログに追記する', () => {
		const { vault, lock, log } = makeVault('twice', 11 * MINUTE);
		clearStaleIndexLock(vault, none);
		writeFileSync(lock, '');
		const at = new Date(Date.now() - 20 * MINUTE);
		utimesSync(lock, at, at);
		clearStaleIndexLock(vault, none);
		assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 2);
	});

	test('ロックが無ければ、プロセスを調べず、何もしない', () => {
		const { vault } = makeVault('no-lock', null);
		assert.equal(clearStaleIndexLock(vault, () => assert.fail('調べてはいけない')), null);
	});

	test('10 分以内なら消さない (プロセスも調べない)', () => {
		const { vault, lock } = makeVault('young', 9 * MINUTE);
		assert.equal(clearStaleIndexLock(vault, () => assert.fail('調べてはいけない')), null);
		assert.equal(existsSync(lock), true);
	});

	test('0 バイトでなければ消さない', () => {
		const { vault, lock } = makeVault('filled', 60 * MINUTE, 'DIRC');
		assert.equal(clearStaleIndexLock(vault, () => assert.fail('調べてはいけない')), null);
		assert.equal(existsSync(lock), true);
	});

	test('ロックより前に始まった git が動いていれば消さず、消していないと知らせる', () => {
		const { vault, lock, log } = makeVault('running', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, () => [Date.now() - 12 * MINUTE]);
		assert.equal(r?.removed, false);
		assert.match(r?.message ?? '', /消していない/);
		assert.equal(existsSync(lock), true);
		assert.equal(existsSync(log), false);
	});

	// ロックができた後に始まった git は、持ち主ではない。ほかのプロジェクトの git がいつも動いている PC でも消せるようにする
	test('ロックより後に始まった git だけなら消す', () => {
		const { vault, lock } = makeVault('later', 11 * MINUTE);
		assert.equal(clearStaleIndexLock(vault, () => [Date.now() - 5 * MINUTE])?.removed, true);
		assert.equal(existsSync(lock), false);
	});

	test('プロセスを調べられなければ消さず、消していないと知らせる', () => {
		const { vault, lock } = makeVault('unknown', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, () => null);
		assert.equal(r?.removed, false);
		assert.equal(existsSync(lock), true);
	});

	// rebase の途中の状態が残ったままロックだけを消すと、次の同期の commit の後に rebase --abort が走り、書いたノートが作業フォルダから消える (ai-agent-tools が再現)
	for (const dir of ['rebase-merge', 'rebase-apply']) {
		test(`.git/${dir} が残っていれば消さず、消していないと知らせる (プロセスも調べない)`, () => {
			const { vault, lock, log } = makeVault(dir, 11 * MINUTE);
			mkdirSync(join(vault, '.git', dir));
			const r = clearStaleIndexLock(vault, () => assert.fail('調べてはいけない'));
			assert.equal(r?.removed, false);
			assert.match(r?.message ?? '', new RegExp(`^⚠️.*${dir}.*消していない`));
			assert.equal(existsSync(lock), true);
			assert.equal(existsSync(log), false);
		});
	}

	test('プロセスを調べている間に rebase の途中の状態ができたら、消さない', () => {
		const { vault, lock } = makeVault('rebase-while', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, () => {
			mkdirSync(join(vault, '.git', 'rebase-merge'));
			return [];
		});
		assert.equal(r?.removed, false);
		assert.match(r?.message ?? '', /控えて/);
		assert.equal(existsSync(lock), true);
	});

	// safe-push の取り込みが途中で止まった印。作業フォルダが半端なことがあり、ファイルも印もロックも触らずに ai-agent-tools へ知らせる約束 (532-A)
	test('safe-push の印 (.git/safe-push-pull.json) が残っていれば消さず、触らずに知らせるよう伝える (プロセスも調べない)', () => {
		const { vault, lock, log } = makeVault('pull-mark', 11 * MINUTE);
		const mark = join(vault, '.git', 'safe-push-pull.json');
		writeFileSync(mark, '{}');
		const r = clearStaleIndexLock(vault, () => assert.fail('調べてはいけない'));
		assert.equal(r?.removed, false);
		assert.match(r?.message ?? '', /^⚠️.*safe-push-pull\.json.*消していない.*触らずに.*ai-agent-tools/);
		assert.equal(existsSync(lock), true);
		assert.equal(existsSync(mark), true);
		assert.equal(existsSync(log), false);
	});

	test('プロセスを調べている間に safe-push の印ができたら、消さない', () => {
		const { vault, lock } = makeVault('mark-while', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, () => {
			writeFileSync(join(vault, '.git', 'safe-push-pull.json'), '{}');
			return [];
		});
		assert.equal(r?.removed, false);
		assert.match(r?.message ?? '', /safe-push-pull\.json/);
		assert.equal(existsSync(lock), true);
	});

	// 手で git rebase --abort を流すと書いたノートが消えるので、控えるよう促す文を印の文で隠さない
	test('rebase の途中の状態と印の両方があれば、rebase の知らせを出す', () => {
		const { vault, lock } = makeVault('mark-and-rebase', 11 * MINUTE);
		mkdirSync(join(vault, '.git', 'rebase-merge'));
		writeFileSync(join(vault, '.git', 'safe-push-pull.json'), '{}');
		const r = clearStaleIndexLock(vault, () => assert.fail('調べてはいけない'));
		assert.match(r?.message ?? '', /rebase-merge.*控えて/);
		assert.equal(existsSync(lock), true);
	});

	test('調べている間に取り直されたロックは消さない', () => {
		const { vault, lock } = makeVault('retaken', 11 * MINUTE);
		const r = clearStaleIndexLock(vault, () => {
			rmSync(lock);
			writeFileSync(lock, '');
			return [];
		});
		// null を返すと、呼ぶ側が続けて同期し、フックの上限を超えうる。調べた回は、知らせる文が無くても null にしない
		assert.deepEqual(r, { removed: false, message: '' });
		assert.equal(existsSync(lock), true);
	});

	test('調べている間にロックが無くなったら、何も知らせず、その回の同期もさせない', () => {
		const { vault, lock } = makeVault('gone', 11 * MINUTE);
		assert.deepEqual(clearStaleIndexLock(vault, () => {
			rmSync(lock);
			return [];
		}), { removed: false, message: '' });
	});
});

describe('gitStarts (psls の出力から、git の開始時刻を取る)', () => {
	const at = '2026-12-27T14:17:00+09:00';
	const row = (name: string, creation: string | null, cmdline = name) => ({ pid: 1, ppid: 0, name, exe: name, creation, cmdline, memBytes: 1 });

	test('git だけを拾い、ほかのプロセスと fsmonitor の常駐は除く', () => {
		const json = JSON.stringify([row('git.exe', at), row('git', at), row('digit.exe', at), row('node.exe', at, 'node git'), row('git.exe', at, 'git fsmonitor--daemon run')]);
		assert.deepEqual(gitStarts(json), [Date.parse(at), Date.parse(at)]);
	});

	test('開始時刻の取れない git は、前から動いているものとして扱う', () => {
		assert.deepEqual(gitStarts(JSON.stringify([row('git.exe', null)])), [0]);
	});

	test('読めない出力は null (調べられなかった)', () => {
		assert.equal(gitStarts('こわれた'), null);
		assert.equal(gitStarts(''), null);
		assert.equal(gitStarts('{}'), null);
	});

	// psls は、一覧を取れなくても空の結果で成功する。正常なら psls 自身の行 (引数に git を含む) が必ず入る
	test('0 件も null (調べられなかった)。git が動いていないとは読まない', () => {
		assert.equal(gitStarts('[]'), null);
		assert.deepEqual(gitStarts(JSON.stringify([row('psls.exe', at, 'psls --json git')])), []);
	});
});

describe('sync-obsidian-vault と残った index.lock', () => {
	function runHook(vault: string, psls: string | undefined) {
		const log = join(vault, 'safe-push.log');
		const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
		const env: NodeJS.ProcessEnv = { ...process.env, [pathKey]: fakeBin + delimiter + (process.env[pathKey] ?? ''), AI_AGENT_OBSIDIAN_VAULT: vault, FAKE_SAFE_PUSH_LOG: log };
		delete env.FAKE_PSLS;
		if (psls !== undefined) env.FAKE_PSLS = psls;
		const r = spawnSync('node', [syncHook], { input: JSON.stringify({ hook_event_name: 'Stop' }), env, timeout: 40000, encoding: 'utf8' });
		assert.equal(r.status, 0, r.stderr);
		return { message: r.stdout === '' ? '' : JSON.parse(r.stdout).systemMessage as string, synced: existsSync(log) };
	}

	const pslsRow = '{"pid":1,"ppid":0,"name":"psls.exe","creation":null,"cmdline":"psls --json git"}';

	// プロセスを調べるのに十数秒かかることがある。続けて同期すると、フックの上限を超えて強制終了され、またロックが残る
	test('消したら日時を付けて知らせ、その回は同期しない。次の回に同期する', slow, () => {
		const { vault, lock } = makeVault('hook-old', 11 * MINUTE);
		const first = runHook(vault, `[${pslsRow}]`);
		assert.match(first.message, /^🧹\d{2}\/\d{2} \d{2}:\d{2} .*index\.lock.*消した/);
		assert.equal(first.synced, false);
		assert.equal(existsSync(lock), false);
		assert.deepEqual(runHook(vault, undefined), { message: '', synced: true });
	});

	test('ロックより前からの git が動いていれば、消さずに知らせ、同期しない', slow, () => {
		const { vault, lock } = makeVault('hook-running', 11 * MINUTE);
		const r = runHook(vault, `[${pslsRow},{"pid":2,"ppid":1,"name":"git.exe","creation":"2026-01-01T00:00:00+09:00","cmdline":"git add"}]`);
		assert.match(r.message, /^⚠️.*動いている git がある.*消していない/);
		assert.equal(r.synced, false);
		assert.equal(existsSync(lock), true);
	});

	test('rebase の途中の状態が残っていれば、消さずに知らせ、同期しない', slow, () => {
		const { vault, lock } = makeVault('hook-rebase', 11 * MINUTE);
		mkdirSync(join(vault, '.git', 'rebase-merge'));
		const r = runHook(vault, `[${pslsRow}]`);
		assert.match(r.message, /^⚠️.*rebase-merge.*消していない/);
		assert.equal(r.synced, false);
		assert.equal(existsSync(lock), true);
	});

	test('調べられなければ消さずに知らせ、同期しない', slow, () => {
		const { vault, lock } = makeVault('hook-unknown', 11 * MINUTE);
		const r = runHook(vault, undefined);
		assert.match(r.message, /^⚠️\d{2}\/\d{2} \d{2}:\d{2} .*消していない/);
		assert.equal(r.synced, false);
		assert.equal(existsSync(lock), true);
	});

	test('新しいロックなら、今までどおり同期に任せる', slow, () => {
		const { vault, lock } = makeVault('hook-young', 1 * MINUTE);
		assert.equal(runHook(vault, undefined).synced, true);
		assert.equal(existsSync(lock), true);
	});
});
