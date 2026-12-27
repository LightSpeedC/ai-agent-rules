import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 課題 i261221-01: worktree の置き場を決めているプロジェクトで、置き場の外に worktree を作る start_session を止める
// 置き場は環境変数 AI_AGENT_WORKTREE_DIR（プロジェクトの .claude/settings.json の env）で指定する。無ければ何もしない
const root = resolve(import.meta.dirname, '..');
const hook = join(root, 'tools/80_ops/claude-hooks/guard-worktree-dir.ts');
const base = join(root, 'tmp', 'worktree-dir-test', String(Date.now()));
const project = join(base, 'project');
const inWt = join(project, '_wt', 'child');
const inApp = join(project, '.claude', 'worktrees', 'child');

function run(toolInput: object, opts: { dir?: string | null; cwd?: string; tool?: string; raw?: string; projectDir?: string | null } = {}) {
	const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: opts.projectDir ?? project };
	if (opts.projectDir === null) delete env.CLAUDE_PROJECT_DIR;
	const dir = opts.dir === undefined ? '_wt' : opts.dir;
	if (dir === null) delete env.AI_AGENT_WORKTREE_DIR;
	else env.AI_AGENT_WORKTREE_DIR = dir;
	const input = opts.raw ?? JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: opts.tool ?? 'mcp__ccd_session__start_session', cwd: opts.cwd ?? project, tool_input: toolInput });
	const r = spawnSync('node', [hook], { input, env, timeout: 15000, encoding: 'utf8' });
	assert.equal(r.status, 0, r.stderr);
	return r.stdout === '' ? undefined : JSON.parse(r.stdout).hookSpecificOutput;
}

const start = { initiation: 'user_asked', title: 'child', name: 'child' };

describe('guard-worktree-dir（worktree の置き場の外に作る start_session を止める）', () => {
	before(() => {
		mkdirSync(join(project, '.git'), { recursive: true });
		mkdirSync(inWt, { recursive: true });
		mkdirSync(inApp, { recursive: true });
		// worktree の中は、.git がファイル
		writeFileSync(join(inWt, '.git'), 'gitdir: x\n');
	}, { timeout: 60000 });

	after(() => {
		rmSync(base, { recursive: true, force: true });
	});

	test('use_worktree: true は止め、置き場と正しい指定を理由に書く', { timeout: 30000 }, () => {
		const d = run({ ...start, use_worktree: true });
		assert.equal(d?.permissionDecision, 'deny');
		assert.match(d.permissionDecisionReason, /git worktree add/);
		assert.match(d.permissionDecisionReason, /use_worktree: false/);
		// cwd は OS の区切りで示す
		assert.ok(d.permissionDecisionReason.includes(join(project, '_wt', 'child')), d.permissionDecisionReason);
	});

	test('置き場の下を cwd にしていても、use_worktree: true は別の worktree を作るので止める', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: true, cwd: inWt })?.permissionDecision, 'deny');
	});

	test('use_worktree: false で、cwd が置き場の下なら通す', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: false, cwd: inWt }), undefined);
	});

	test('use_worktree: false で、cwd を指定しない（このフォルダを共有する）なら通す', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: false }), undefined);
	});

	test('cwd が .claude/worktrees の下なら、use_worktree: false でも止める', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: false, cwd: inApp })?.permissionDecision, 'deny');
	});

	test('use_worktree を省いても、素のフォルダのセッションは通す（共有する）', { timeout: 30000 }, () => {
		assert.equal(run(start), undefined);
	});

	test('use_worktree を省き、呼び元が worktree の中なら止める（自分の worktree が作られる）', { timeout: 30000 }, () => {
		assert.equal(run(start, { cwd: inWt })?.permissionDecision, 'deny');
	});

	test('proposal_id だけの呼び出し・cloud・ssh は通す', { timeout: 30000 }, () => {
		assert.equal(run({ proposal_id: 'task_1' }), undefined);
		assert.equal(run({ ...start, target: 'cloud', use_worktree: true }), undefined);
		assert.equal(run({ ...start, target: 'ssh', host: 'h', use_worktree: true }), undefined);
	});

	test('別のプロジェクトを cwd にした起動は通す', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: true, cwd: join(base, 'other') }), undefined);
	});

	test('置き場の指定が無いプロジェクトでは何もしない', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: true }, { dir: null }), undefined);
	});

	test('proposal_id に prompt を付けた起動は、use_worktree を見て止める', { timeout: 30000 }, () => {
		assert.equal(run({ proposal_id: 'task_1', prompt: 'x', use_worktree: true })?.permissionDecision, 'deny');
	});

	test('offer の題だけの呼び出しは、worktree の中からでも通す（直しようが無いため）', { timeout: 30000 }, () => {
		assert.equal(run({ initiation: 'offer', title: 't' }, { cwd: inWt }), undefined);
	});

	test('案内の git worktree add は、本体の置き場の絶対パスを指す', { timeout: 30000 }, () => {
		const d = run(start, { cwd: inWt });
		assert.ok(d.permissionDecisionReason.includes(`git worktree add "${join(project, '_wt', 'child')}"`), d.permissionDecisionReason);
	});

	test('案内に、own_initiative と fork のときの代わりの手を書く', { timeout: 30000 }, () => {
		const reason = run({ ...start, use_worktree: true }).permissionDecisionReason;
		assert.match(reason, /own_initiative/);
		assert.match(reason, /fork/);
	});

	test('呼び元が worktree の下位フォルダでも、worktree の中とみなす', { timeout: 30000 }, () => {
		const sub = join(inWt, 'sub');
		mkdirSync(sub, { recursive: true });
		assert.equal(run(start, { cwd: sub })?.permissionDecision, 'deny');
	});

	test('呼び元が .claude/worktrees の下なら、cwd を省いた共有の起動も止める', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: false }, { cwd: inApp })?.permissionDecision, 'deny');
	});

	test('~ で書いた cwd は、ホームに展開して比べる（別の場所は通す）', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: true, cwd: '~/dummy-other-project' }), undefined);
	});

	test('CLAUDE_PROJECT_DIR が worktree の中でも、本体の置き場を使う', { timeout: 30000 }, () => {
		for (const dir of [inWt, inApp]) {
			const d = run({ ...start, use_worktree: true }, { projectDir: dir });
			assert.ok(d.permissionDecisionReason.includes(join(project, '_wt', 'child')), d.permissionDecisionReason);
		}
	});

	test('CLAUDE_PROJECT_DIR が無ければ、呼び元の cwd を本体とする。置き場の末尾の区切りは無視する', { timeout: 30000 }, () => {
		const d = run({ ...start, use_worktree: true }, { projectDir: null, dir: '_wt\\' });
		assert.ok(d.permissionDecisionReason.includes(join(project, '_wt', 'child')), d.permissionDecisionReason);
	});

	test('置き場が本体の外になる指定は使わない（何もしない）', { timeout: 30000 }, () => {
		assert.equal(run({ ...start, use_worktree: true }, { dir: join(base, 'outside') }), undefined);
	});

	test('ほかのツールと、読めない入力は通す', { timeout: 30000 }, () => {
		assert.equal(run({ use_worktree: true }, { tool: 'Bash' }), undefined);
		assert.equal(run({}, { raw: 'JSON ではない' }), undefined);
	});
});
