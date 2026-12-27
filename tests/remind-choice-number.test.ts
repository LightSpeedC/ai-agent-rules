import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

// 課題 i261218-02 (決定 i261105-01-d15 の 504-A): 選択肢の番号の差し戻しが 19 回あった (調査 r261218-01)。
// UserPromptSubmit のフックで、予約済み・決定済みの最大の番号を、発言ごとに差し込む。番号は予約しない (予約は issue choice next だけ)。
const root = resolve(import.meta.dirname, '..');
const hook = join(root, 'tools/80_ops/claude-hooks/remind-choice-number.ts');

let base = '';
let project = '';
let numbers = '';
before(() => {
	base = mkdtempSync(join(tmpdir(), 'remind-choice-'));
	project = join(base, 'project');
	numbers = join(base, 'numbers');
	mkdirSync(join(project, 'notes/40_issues/items'), { recursive: true });
	mkdirSync(join(project, 'notes/40_issues/decisions'), { recursive: true });
	writeFileSync(join(project, 'notes/40_issues/items/project-uuid.txt'), 'project_uuid: abc123\n');
	writeFileSync(join(project, 'notes/40_issues/decisions/i1-d1.md'), '---\ntitle: 12: 何かの問い\nchosen: A\n---\n12-A を選んだ\n');
	mkdirSync(join(numbers, 'uuid_abc123_session', 'choices', '34'), { recursive: true });
	mkdirSync(join(numbers, 'uuid_other_session', 'choices', '999'), { recursive: true });
});
after(() => rmSync(base, { recursive: true, force: true }));

function run(payload: Record<string, unknown>): { context: string; raw: string } {
	const r = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [hook], {
		input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', ...payload }),
		encoding: 'utf8',
		timeout: 15000,
		env: { ...process.env, AI_AGENT_TOOLS_NUMBERS_DIR: numbers },
	});
	if (!r.stdout.trim()) return { context: '', raw: '' };
	const out = JSON.parse(r.stdout);
	return { context: out.hookSpecificOutput?.additionalContext ?? '', raw: r.stdout };
}

describe('番号を差し込む', () => {
	test('予約と決定のうち、最大の番号を出し、issue choice next で取るよう添える', () => {
		const r = run({ prompt: '進めて', cwd: project });
		assert.match(r.context, /最大は 34/);
		assert.match(r.context, /issue choice next/);
	});
	// 2026-12-19 の決定: 毎回の発言に差し込む分を減らす。Stop の差し戻しは文に書かなくても動く
	test('差し込む文は 1 行に縮め、最大の番号と取り方だけを書く', () => {
		const r = run({ prompt: '進めて', cwd: project });
		assert.equal(r.context, '選択肢の番号は issue choice next で取る (予約済みの最大は 34)。');
		assert.doesNotMatch(r.context, /Stop|差し戻|共通ルール/);
	});
	test('予約があるときは、決定に残る旧い大きな連番ではなく、予約の最大を出す', () => {
		writeFileSync(join(project, 'notes/40_issues/decisions/i1-d9.md'), '---\ntitle: 1148: 旧い連番\nchosen: A\n---\n1148-A\n');
		const r = run({ prompt: '進めて', cwd: project });
		assert.match(r.context, /最大は 34/);
		assert.doesNotMatch(r.context, /1148/);
		rmSync(join(project, 'notes/40_issues/decisions/i1-d9.md'));
	});
	test('ほかのプロジェクトの予約は数えない', () => {
		assert.doesNotMatch(run({ prompt: '進めて', cwd: project }).context, /999/);
	});
	test('決定に出てくる番号だけのときも最大を出す', () => {
		rmSync(join(numbers, 'uuid_abc123_session'), { recursive: true, force: true });
		assert.match(run({ prompt: '進めて', cwd: project }).context, /最大は 12/);
	});
	test('番号を予約しない (予約の置き場を増やさない)', () => {
		run({ prompt: '進めて', cwd: project });
		const r = spawnSync('node', ['-e', `console.log(require('node:fs').readdirSync(${JSON.stringify(numbers)}).join(','))`], { encoding: 'utf8' });
		assert.equal(r.stdout.trim(), 'uuid_other_session');
	});
});

describe('何も出さないもの', () => {
	test('issue を使っていないプロジェクト (project-uuid.txt が無い)', () => {
		assert.equal(run({ prompt: '進めて', cwd: base }).raw, '');
	});
	test('cwd が無い', () => assert.equal(run({ prompt: '進めて' }).raw, ''));
	test('prompt が無い', () => assert.equal(run({ cwd: project }).raw, ''));
	test('入力が JSON でない', () => {
		const r = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [hook], { input: '壊れた入力', encoding: 'utf8', timeout: 15000 });
		assert.equal(r.stdout.trim(), '');
	});
});
