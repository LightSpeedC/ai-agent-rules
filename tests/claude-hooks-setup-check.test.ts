import '../tools/40_test/sandbox.ts';
import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { run as linkSkills } from '../tools/10_setup/link-skills.ts';
import { command, setupCheck } from '../tools/80_ops/claude-hooks/setup-check.ts';

// 課題 i261107-02 (決定 514-A): セッションを開いたとき、足りない skill のリンクは自動で張り、フックの登録の不足は知らせるだけにする
// 本物の ~/.claude には触らない。元・置き先・設定・一覧は、すべて tmp/ の下を渡す
const root = realpathSync.native(resolve(import.meta.dirname, '..')).replaceAll('\\', '/');
const entry = join(root, 'tools/80_ops/claude-hooks/session-start.ts');
const base = join(root, 'tmp', `setup-check-test-${process.pid}-${Date.now()}`);
const MARKER = 'dummy-0123456789';
const slow = { timeout: 60000 };
let n = 0;
let src = '';
let home = '';
let dest = '';
let settings = '';
let list = '';

const cmd = (script: string) => `node "${root}/tools/80_ops/claude-hooks/${script}"`;
const hook = (script: string) => ({ hooks: [{ type: 'command', command: cmd(script), timeout: 15 }] });

function put(...scripts: string[]): void {
	writeFileSync(settings, JSON.stringify({ env: { DUMMY_VALUE: MARKER }, hooks: { UserPromptSubmit: scripts.map(hook) } }, null, 2) + '\n');
}

async function check(source: string | undefined = 'startup'): Promise<string> {
	const lines = await setupCheck({ source }, { link: ['--src', src, '--dest', dest], hooks: ['--settings', settings, '--list', list] });
	const out = lines.join('\n');
	assert.ok(!out.includes(MARKER), `設定の中の値が表示された: ${out}`);
	return out;
}

describe('setup-check（セッションを開いたときに skill とフックの揃いを見る）', () => {
	beforeEach(() => {
		const dir = join(base, String(++n));
		src = join(dir, 'skills');
		home = join(dir, 'home');
		dest = join(home, 'skills');
		settings = join(home, 'settings.json');
		list = join(dir, 'list.json');
		mkdirSync(home, { recursive: true });
		for (const name of ['light-a', 'light-b']) {
			mkdirSync(join(src, name), { recursive: true });
			writeFileSync(join(src, name, 'SKILL.md'), `# ${name}\n`);
		}
		writeFileSync(list, JSON.stringify([
			{ event: 'UserPromptSubmit', script: 'remind-title-color.ts', timeout: 15 },
			{ event: 'UserPromptSubmit', script: 'remind-choice-number.ts', timeout: 15 },
			{ event: 'UserPromptSubmit', script: 'stop-cron-on-halt.ts', timeout: 15, pending: '確認中' },
		]));
		put('remind-title-color.ts', 'remind-choice-number.ts');
	});

	after(() => {
		rmSync(base, { recursive: true, force: true });
	});

	test('足りない skill のリンクを張って名前を知らせ、2 回目は何も言わない', slow, async () => {
		const out = await check();
		assert.match(out, /✅.*2 個.*light-a.*light-b/);
		assert.ok(lstatSync(join(dest, 'light-a')).isSymbolicLink());
		assert.equal(await check(), '');
	});

	test('フックの登録が足りなければ、名前と見るコマンドを知らせるだけで、設定も控えも書かない', slow, async () => {
		await check();
		put('remind-title-color.ts');
		const before = readFileSync(settings);
		const out = await check();
		assert.match(out, /⚠️.*1 個.*remind-choice-number\.ts/);
		// どのプロジェクトから開いても流せるよう、道具は絶対の置き場で示す
		assert.match(out, /node "[^"]+\/tools\/10_setup\/register-hooks\.ts"/);
		assert.deepEqual(readFileSync(settings), before);
		assert.deepEqual(readdirSync(home).sort(), ['settings.json', 'skills']);
	});

	test('登録するかが未定 (pending) のフックは、足りないと数えない', slow, async () => {
		await check();
		// 確かめられなかったときも名前は出ないので、何も出ないことまで見る
		assert.equal(await check(), '');
	});

	test('見るコマンドは、道具がホームの下にあれば $HOME で書き、ホームの名前を出さない', slow, () => {
		assert.match(command('register-hooks.ts', resolve(root, '..')), /^node "\$HOME\/[^"]+\/tools\/10_setup\/register-hooks\.ts"$/);
		assert.equal(command('register-hooks.ts', join(root, 'tmp')), `node "${resolve(import.meta.dirname, '..').replaceAll('\\', '/')}/tools/10_setup/register-hooks.ts"`);
	});

	test('一覧と違う登録は、足りないと言わず、要確認の件数で知らせる', slow, async () => {
		await check();
		writeFileSync(settings, readFileSync(settings, 'utf8').replace('"timeout": 15', '"timeout": 16'));
		const out = await check();
		assert.match(out, /⚠️.*要確認.*1 件/);
		assert.doesNotMatch(out, /足りない/);
	});

	test('設定を読めないときも skill は張り、確かめられなかったと知らせる', slow, async () => {
		writeFileSync(settings, `{ 壊れている ${MARKER}`);
		const out = await check();
		assert.ok(existsSync(join(dest, 'light-a', 'SKILL.md')));
		assert.match(out, /⚠️.*フック.*確かめられなかった/);
	});

	test('skill の元が無いときも、フックの不足は知らせる', slow, async () => {
		rmSync(src, { recursive: true });
		put('remind-title-color.ts');
		const out = await check();
		assert.match(out, /⚠️.*skill.*確かめられなかった/);
		assert.match(out, /remind-choice-number\.ts/);
	});

	test('手で置いた同じ名前のフォルダは変えず、名前と理由を知らせる', slow, async () => {
		mkdirSync(join(dest, 'light-a'), { recursive: true });
		const out = await check();
		assert.match(out, /⚠️.*light-a/);
		assert.ok(!lstatSync(join(dest, 'light-a')).isSymbolicLink());
	});

	test('compact・知らない source・source なしでは、何もしない', slow, async () => {
		for (const source of ['compact', 'other']) assert.equal(await check(source), '');
		assert.deepEqual(await setupCheck({}, { link: ['--src', src, '--dest', dest], hooks: ['--settings', settings, '--list', list] }), []);
		assert.equal(existsSync(dest), false);
	});

	test('resume と clear でも確かめる', slow, async () => {
		assert.match(await check('resume'), /light-a/);
		rmSync(join(dest, 'light-a'));
		assert.match(await check('clear'), /light-a/);
	});

	// 2 つのセッションを同時に開くと、無いと見てから張るまでの間に、もう片方が張る
	test('張る直前に別のセッションが同じリンクを張っていたら、失敗と数えない', slow, () => {
		const lines: string[] = [];
		const add = (s: string) => void lines.push(s);
		const code = linkSkills(['--src', src, '--dest', dest], add, add, { beforeLink: (from, to) => symlinkSync(from, to, 'dir') });
		assert.equal(code, 0, lines.join('\n'));
		assert.match(lines.join('\n'), /張った: 0 個 \/ そのまま: 2 個/);
	});

	// worktree の中の道具は、リンクを張らずに止まる。その分も、入口がセッションを止めずに知らせることを見る
	test('入口: setup を並べたときだけ動き、結果が画面と会話の両方に届く', slow, () => {
		const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: home };
		const start = (...names: string[]) => {
			const r = spawnSync('node', [entry, ...names], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }), env, timeout: 30000, encoding: 'utf8' });
			assert.equal(r.status, 0, r.stderr);
			return r.stdout;
		};
		assert.equal(start('resume'), '');
		assert.equal(existsSync(dest), false);
		const out = JSON.parse(start('setup'));
		const line = out.systemMessage.split('\n').find((s: string) => s.includes('skill'));
		assert.ok(line, out.systemMessage);
		assert.ok(out.hookSpecificOutput.additionalContext.includes(line));
		assert.ok(!JSON.stringify(out).includes(MARKER));
		if (lstatSync(join(root, '.git')).isFile()) return;
		assert.ok(existsSync(join(dest, 'light-git', 'SKILL.md')));
		// 本物の一覧と比べるので、試験の設定には足りない登録がある
		assert.match(out.systemMessage, /フックの登録: 足りない登録が \d+ 個/);
		assert.doesNotMatch(out.systemMessage, /確かめられなかった/);
	});
});
