import '../tools/40_test/sandbox.ts';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

// 課題 i261114-01 (決定 422-A): 利用者の発言を受けるたびに、タイトルの状態の色を付け替えるよう 1 行で促す UserPromptSubmit フック。
// 共通ルール「セッションのタイトルに状態の色を付ける」の文は残す (423-A)。フックは止めず、促すだけ。
const root = resolve(import.meta.dirname, '..');
const hook = join(root, 'tools/80_ops/claude-hooks/remind-title-color.ts');

function runHook(stdin: string): { status: number | null; context: string } {
	const r = spawnSync('node', [hook], { input: stdin, encoding: 'utf8', timeout: 15000 });
	if (!r.stdout.trim()) return { status: r.status, context: '' };
	const out = JSON.parse(r.stdout);
	assert.equal(out.hookSpecificOutput?.hookEventName, 'UserPromptSubmit');
	return { status: r.status, context: out.hookSpecificOutput?.additionalContext ?? '' };
}

describe('remind-title-color (UserPromptSubmit フック)', () => {
	// 2026-12-19 の決定: 毎回の発言に差し込む分を減らす。色の意味と呼び先だけを 1 行で出し、細則は共通ルールに任せる
	test('発言を受けたら、タイトルの先頭に付ける 4 色の意味と呼び先を 1 行で差し込む', () => {
		const r = runHook(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '次を進めて' }));
		assert.equal(r.status, 0);
		assert.equal(r.context, 'タイトルの先頭に状態の色を付ける (set_session_title、self): 🟢作業中 🔴答え待ち 🟡結果待ち 🔵待機。');
	});

	test('差し込む文は 70 文字以内 (旧い文は 260 文字だった。いまは 64 文字)', () => {
		const r = runHook(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '次を進めて' }));
		assert.ok([...r.context].length <= 70, `文字数 ${[...r.context].length}`);
	});

	test('プロジェクトが決める色 (🟠🟣🟤) と、細則の言い回しは、毎回の文に出さない', () => {
		const r = runHook(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '次を進めて' }));
		assert.doesNotMatch(r.context, /🟠|🟣|🟤/);
		assert.doesNotMatch(r.context, /空白を置かない|利用者が設定したタイトル|共通ルール/);
	});

	test('入力が読めなければ、何も出さない', () => {
		const r = runHook('not json');
		assert.equal(r.status, 0);
		assert.equal(r.context, '');
	});

	test('prompt が無ければ、何も出さない', () => {
		assert.equal(runHook(JSON.stringify({ hook_event_name: 'UserPromptSubmit' })).context, '');
	});
});
