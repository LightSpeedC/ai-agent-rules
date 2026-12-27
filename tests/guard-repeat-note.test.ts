import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

// 課題 i261218-01 (決定 i261105-01-d14 の 503-A): 止めた後も同じ型が再発する (調査 r261218-01)。
// 拒否の文を、次の 1 回で直る形にする。cd は書き直した後のコマンドを出し、同じ型を止めた直後にもう一度打ったときは、文を変える。止める条件は変えない。
const root = resolve(import.meta.dirname, '..');
const hooks = join(root, 'tools/80_ops/claude-hooks');

let stateDir = '';
let dir = '';
before(() => {
	stateDir = mkdtempSync(join(tmpdir(), 'repeat-note-state-'));
	dir = mkdtempSync(join(tmpdir(), 'repeat-note-md-'));
	writeFileSync(join(dir, 'README.html'), '<p>正本</p>');
	writeFileSync(join(dir, 'README.md'), '生成物');
});
after(() => {
	rmSync(stateDir, { recursive: true, force: true });
	rmSync(dir, { recursive: true, force: true });
});

function run(hook: string, payload: Record<string, unknown>): { denied: boolean; reason: string } {
	const input = JSON.stringify({ hook_event_name: 'PreToolUse', ...payload });
	const r = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [join(hooks, hook)], {
		input,
		encoding: 'utf8',
		timeout: 15000,
		env: { ...process.env, CLAUDE_REPEAT_GUARD_DIR: stateDir },
	});
	if (!r.stdout.trim()) return { denied: false, reason: '' };
	const out = JSON.parse(r.stdout);
	return { denied: out.hookSpecificOutput?.permissionDecision === 'deny', reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
}

const cd = (command: string, transcript = 'a.jsonl') => run('guard-bash-cd.ts', { tool_name: 'Bash', tool_input: { command }, transcript_path: `X:/t/${transcript}` });
const md = (transcript = 'a.jsonl') => run('guard-generated-md.ts', { tool_name: 'Edit', tool_input: { file_path: join(dir, 'README.md'), old_string: 'a', new_string: 'b' }, transcript_path: `X:/t/${transcript}` });

describe('cd: 書き直したコマンドを出す', () => {
	test('cd X && git … は git -C X … に書き直して出す', () => {
		const r = cd('cd C:/work/x && git status --short', 's1.jsonl');
		assert.equal(r.denied, true);
		assert.match(r.reason, /git -C C:\/work\/x status --short/);
	});
	test('cd X && git のほかのコマンドは、X を絶対パスで引数に渡すよう案内する', () => {
		const r = cd('cd C:/work/x && ls', 's2.jsonl');
		assert.equal(r.denied, true);
		assert.match(r.reason, /C:\/work\/x/);
		assert.match(r.reason, /絶対パス/);
	});
	test('引用符つきのパスも書き直す', () => {
		const r = cd('cd "C:/work/my dir" && git log -1', 's3.jsonl');
		assert.match(r.reason, /git -C "C:\/work\/my dir" log -1/);
	});
	test('従来の案内 (絶対パス・git -C) は残る', () => {
		const r = cd('pushd C:/w', 's4.jsonl');
		assert.match(r.reason, /絶対パス/);
		assert.match(r.reason, /git -C/);
	});
});

describe('同じ型を止めた直後の再試行は、文を変える', () => {
	test('cd: 1 回目は通常の文、直後の 2 回目は「直前にも止めた」と出す', () => {
		const first = cd('cd C:/work/a', 'r1.jsonl');
		assert.equal(first.denied, true);
		assert.doesNotMatch(first.reason, /直前にも止めた/);
		const second = cd('cd C:/work/a', 'r1.jsonl');
		assert.equal(second.denied, true);
		assert.match(second.reason, /直前にも止めた/);
	});
	test('cd: 別のセッション (会話ログ) の分は数えない', () => {
		cd('cd C:/work/a', 'r2a.jsonl');
		assert.doesNotMatch(cd('cd C:/work/a', 'r2b.jsonl').reason, /直前にも止めた/);
	});
	test('cd: 会話ログの場所が無ければ、再試行の印は付けない (止める条件は変えない)', () => {
		const r = run('guard-bash-cd.ts', { tool_name: 'Bash', tool_input: { command: 'cd C:/work/a' } });
		assert.equal(r.denied, true);
		assert.doesNotMatch(r.reason, /直前にも止めた/);
	});
	test('生成物 .md: 直後の 2 回目は「直前にも止めた」と出す', () => {
		const first = md('r3.jsonl');
		assert.equal(first.denied, true);
		assert.doesNotMatch(first.reason, /直前にも止めた/);
		assert.match(md('r3.jsonl').reason, /直前にも止めた/);
	});
	test('型が違えば数えない (cd の後の .md は 1 回目の文)', () => {
		cd('cd C:/work/a', 'r4.jsonl');
		assert.doesNotMatch(md('r4.jsonl').reason, /直前にも止めた/);
	});
	test('止めない呼び出しは、印を付けない', () => {
		cd('git -C C:/w status', 'r5.jsonl');
		assert.doesNotMatch(cd('cd C:/work/a', 'r5.jsonl').reason, /直前にも止めた/);
	});
});
