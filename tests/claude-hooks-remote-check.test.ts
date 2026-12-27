import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { remoteCheck } from '../tools/80_ops/claude-hooks/remote-check.ts';

// 決定 509-A: 再開で、前回の応答から 12 時間を超えていたら、fetch して遅れた件数を出す（取り込みはしない）
// フック本体は session-start.ts の引数 remote。テストは本番のリポジトリ・~/.claude に触れず、tmp/ の一時リポジトリで動かす
const root = resolve(import.meta.dirname, '..');
const hooksDir = join(root, 'tools/80_ops/claude-hooks');
const entry = join(hooksDir, 'session-start.ts');
const base = join(root, 'tmp', 'remote-check-test', String(Date.now()));
const HOUR = 60 * 60 * 1000;
const slow = { timeout: 120000 };
// 本番の上限 (手元 3 秒・fetch 10 秒) では、PC が重いと時間切れになる。出す文だけを見る試験は、上限を延ばして直接呼ぶ。入口からの道は 1 件で見る
const LONG = { local: 60_000, fetch: 60_000 };

function git(cwd: string, ...args: string[]) {
	const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 'dummy', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 'dummy' };
	const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`git ${args.join(' ')} 失敗: ${r.stderr}`);
	return r.stdout.trim();
}

function commit(cwd: string, name: string) {
	writeFileSync(join(cwd, name), `${name}\n`);
	git(cwd, 'add', name);
	git(cwd, 'commit', '-m', name);
}

// 入口を、remote だけを動かして呼ぶ。GIT_CEILING_DIRECTORIES で、tmp/ の外（本番のリポジトリ）を探させない
function runRemote(input: object) {
	const env: NodeJS.ProcessEnv = { ...process.env, GIT_CEILING_DIRECTORIES: base };
	delete env.AI_AGENT_OBSIDIAN_VAULT;
	const r = spawnSync('node', [entry, 'remote'], { input: JSON.stringify(input), env, timeout: 90000, encoding: 'utf8' });
	assert.equal(r.status, 0, r.stderr);
	return r.stdout === '' ? undefined : JSON.parse(r.stdout);
}

// 会話の記録を作る。応答の時刻は age ミリ秒前。ファイルの更新時刻は今（再開で記録に追記されても判定が変わらないことを見る）
function transcript(name: string, age: number): string {
	const p = join(base, name);
	const at = new Date(Date.now() - age).toISOString();
	const now = new Date().toISOString();
	writeFileSync(p, `${JSON.stringify({ type: 'assistant', timestamp: at })}\n${JSON.stringify({ type: 'user', timestamp: now })}\n`);
	const t = Date.now() / 1000;
	utimesSync(p, t, t);
	return p;
}

const resume = (cwd: string, transcriptPath: string | undefined, source = 'resume') =>
	({ hook_event_name: 'SessionStart', source, cwd, transcript_path: transcriptPath });

describe('remote-check（再開時の fetch と遅れた件数の案内）', () => {
	let bare: string;
	let work: string;
	let other: string;

	before(() => {
		mkdirSync(base, { recursive: true });
		bare = join(base, 'remote.git');
		git(base, 'init', '--bare', '-b', 'develop', bare);
		// 作業のクローン。リモート名は origin でなくする（origin 固定の書き方を通さない）
		work = join(base, 'work');
		git(base, 'clone', '-o', 'upstream', bare, work);
		git(work, 'checkout', '-b', 'develop');
		commit(work, 'a.txt');
		git(work, 'push', '-u', 'upstream', 'develop');
		other = join(base, 'other');
		git(base, 'clone', '-b', 'develop', bare, other);
	}, slow);

	after(() => {
		rmSync(base, { recursive: true, force: true });
	});

	test('遅れていなければ ✅ を出す', slow, () => {
		const out = remoteCheck(resume(work, transcript('zero.jsonl', 13 * HOUR)), LONG);
		assert.match(out?.message ?? '', /✅.*遅れていない/);
	});

	test('12 時間を超えていれば fetch し、遅れた件数を出す（取り込みはしない）', slow, () => {
		commit(other, 'b.txt');
		git(other, 'push', 'origin', 'develop');
		const remoteSha = git(other, 'rev-parse', 'HEAD');
		const out = remoteCheck(resume(work, transcript('old.jsonl', 13 * HOUR)), LONG);
		assert.match(out?.message ?? '', /🔄.*1 件遅れ/);
		assert.equal(git(work, 'rev-parse', 'upstream/develop'), remoteSha);
		assert.notEqual(git(work, 'rev-parse', 'HEAD'), remoteSha);
	});

	// 入口は本番の上限で動くので、PC が重いと時間切れの文になる。どの文でも、画面と会話の両方に同じ文が届くことを見る
	test('入口 (session-start.ts remote) から、結果が画面と会話の両方に届く', slow, () => {
		const out = runRemote(resume(work, transcript('entry.jsonl', 13 * HOUR)));
		const said = /(リモートより 1 件遅れ|確かめられなかった)/.exec(out.systemMessage)?.[1];
		assert.ok(said, out.systemMessage);
		assert.ok(out.hookSpecificOutput.additionalContext.includes(said), out.hookSpecificOutput.additionalContext);
	});

	test('12 時間以内なら fetch せず、何も出さない', slow, () => {
		commit(other, 'c.txt');
		git(other, 'push', 'origin', 'develop');
		const beforeSha = git(work, 'rev-parse', 'upstream/develop');
		assert.equal(runRemote(resume(work, transcript('recent.jsonl', 11 * HOUR))), undefined);
		assert.equal(git(work, 'rev-parse', 'upstream/develop'), beforeSha);
	});

	test('compact でも、12 時間を超えていれば確かめる', slow, () => {
		const out = remoteCheck(resume(work, transcript('compact.jsonl', 13 * HOUR), 'compact'), LONG);
		assert.match(out?.message ?? '', /件遅れ/);
	});

	test('新規（startup）・記録なし・transcript_path なしでは、何も出さない', slow, () => {
		assert.equal(runRemote(resume(work, transcript('s.jsonl', 13 * HOUR), 'startup')), undefined);
		assert.equal(runRemote(resume(work, join(base, 'none.jsonl'))), undefined);
		assert.equal(runRemote(resume(work, undefined)), undefined);
	});

	test('git の管理外のフォルダでは、何も出さない', slow, () => {
		const notRepo = join(base, 'not-repo');
		mkdirSync(notRepo, { recursive: true });
		// tmp/ の上にある本番のリポジトリを、git に探させない
		process.env.GIT_CEILING_DIRECTORIES = base;
		try {
			assert.equal(remoteCheck(resume(notRepo, transcript('n.jsonl', 13 * HOUR)), LONG), null);
		} finally {
			delete process.env.GIT_CEILING_DIRECTORIES;
		}
	});

	test('追跡ブランチが無ければ ⚠️ で知らせる', slow, () => {
		const lone = join(base, 'lone');
		git(base, 'init', '-b', 'develop', lone);
		commit(lone, 'a.txt');
		const out = remoteCheck(resume(lone, transcript('l.jsonl', 13 * HOUR)), LONG);
		assert.match(out?.message ?? '', /⚠️.*追跡ブランチが無い/);
	});

	test('fetch に失敗したら ⚠️ で知らせる（遅れていないとは言わない）', slow, () => {
		const broken = join(base, 'broken');
		git(base, 'clone', '-b', 'develop', bare, broken);
		git(broken, 'remote', 'set-url', 'origin', join(base, 'nowhere.git'));
		const out = remoteCheck(resume(broken, transcript('f.jsonl', 13 * HOUR)), LONG);
		assert.match(out?.message ?? '', /⚠️.*fetch に失敗/);
		assert.doesNotMatch(out?.message ?? '', /遅れていない/);
	});

	// i261221-02: 重い PC で git が上限を超えると、管理外とみなして黙るか、「追跡ブランチが無い」と誤って出していた。
	// 上限を 1 ミリ秒にして、本物の git を必ず時間切れにする
	test('手元の git が時間切れなら、確かめられなかったと ⚠️ で知らせる（黙らない・追跡ブランチが無いと言わない）', slow, () => {
		const out = remoteCheck(resume(work, transcript('t.jsonl', 13 * HOUR)), { local: 1, fetch: 10_000 });
		assert.match(out?.message ?? '', /⚠️.*時間切れ.*確かめられなかった/);
		assert.doesNotMatch(out?.message ?? '', /追跡ブランチが無い/);
	});

	test('fetch が時間切れなら、確かめられなかったと ⚠️ で知らせる', slow, () => {
		const out = remoteCheck(resume(work, transcript('tf.jsonl', 13 * HOUR)), { local: 60_000, fetch: 1 });
		assert.match(out?.message ?? '', /⚠️.*時間切れ.*確かめられなかった/);
	});
});
