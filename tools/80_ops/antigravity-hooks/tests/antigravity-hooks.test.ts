import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findBase, masked } from '../common.ts';
import { copyTranscript } from '../copy-transcript.ts';
import { evaluateHandoffGuard, isHandoffDeleteCommand } from '../guard-handoff-delete.ts';
import { evaluateGeneratedMdGuard } from '../guard-generated-md.ts';
import { getTargetFormat } from '../convert-after-write.ts';

describe('antigravity-hooks: common', () => {
	it('findBase は .git のある親ディレクトリを返す', () => {
		const tmp = mkdtempSync(join(tmpdir(), 'ag-hooks-'));
		try {
			const sub = join(tmp, 'a', 'b');
			mkdirSync(join(tmp, '.git'));
			mkdirSync(sub, { recursive: true });
			assert.equal(findBase([sub]), tmp);
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('masked はホームディレクトリを ~ に置換する', () => {
		const home = process.env.USERPROFILE || process.env.HOME || '';
		if (home) {
			assert.equal(masked(`${home}\\secret`), '~\\secret');
		}
	});
});

describe('antigravity-hooks: copy-transcript', () => {
	it('transcript.jsonl を etc/history/jsonl/ へコピーし、2回目はスキップする', () => {
		const tmp = mkdtempSync(join(tmpdir(), 'ag-copy-'));
		try {
			const ws = join(tmp, 'ws');
			const logs = join(tmp, 'logs');
			mkdirSync(join(ws, '.git'), { recursive: true });
			mkdirSync(logs, { recursive: true });
			const src = join(logs, 'transcript.jsonl');
			writeFileSync(src, '{"msg":"hello"}\n', 'utf8');

			const res1 = copyTranscript({
				conversationId: 'conv-123',
				workspacePaths: [ws],
				transcriptPath: src,
			});
			assert.equal(res1.copied, 1);
			const dst = join(ws, 'etc', 'history', 'jsonl', 'conv-123-transcript.jsonl');
			assert.equal(existsSync(dst), true);
			assert.equal(readFileSync(dst, 'utf8'), '{"msg":"hello"}\n');

			const res2 = copyTranscript({
				conversationId: 'conv-123',
				workspacePaths: [ws],
				transcriptPath: src,
			});
			assert.equal(res2.copied, 0);
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});
});

describe('antigravity-hooks: guard-handoff-delete', () => {
	it('引継ぎ*.md の削除コマンドを deny する', () => {
		assert.equal(isHandoffDeleteCommand('rm 引継ぎ.md'), true);
		assert.equal(isHandoffDeleteCommand('Remove-Item 引継ぎ-ai-agent-rules.md'), true);
		assert.equal(isHandoffDeleteCommand('echo "test" > 引継ぎ.md'), true);

		const res = evaluateHandoffGuard({
			toolCall: { name: 'run_command', args: { CommandLine: 'rm 引継ぎ.md' } },
		});
		assert.equal(res.decision, 'deny');
	});

	it('通常のコマンドや git commit -m 内の言及、追記 >> は allow する', () => {
		assert.equal(isHandoffDeleteCommand('git status -s'), false);
		assert.equal(isHandoffDeleteCommand('git commit -m "rm 引継ぎ.md のテスト"'), false);
		assert.equal(isHandoffDeleteCommand('echo "add" >> 引継ぎ.md'), false);

		const res = evaluateHandoffGuard({
			toolCall: { name: 'run_command', args: { CommandLine: 'git status -s' } },
		});
		assert.equal(res.decision, 'allow');
	});

	it('不正な JSON 入力でもフェイルセーフ (allow) で終了コード 0 を返す', () => {
		const r = spawnSync('node', ['tools/80_ops/antigravity-hooks/guard-handoff-delete.ts'], {
			input: '{invalid json',
			encoding: 'utf8',
		});
		assert.equal(r.status, 0);
		const out = JSON.parse(r.stdout.trim());
		assert.equal(out.decision, 'allow');
	});
});

describe('antigravity-hooks: convert-after-write', () => {
	it('対象拡張子のみフォーマットを返す', () => {
		assert.deepEqual(getTargetFormat('write_file', 'D:/work/test.ps1'), { path: 'D:/work/test.ps1', format: 'ps1' });
		assert.deepEqual(getTargetFormat('edit_file', 'D:/work/index.html'), { path: 'D:/work/index.html', format: 'html' });
		assert.equal(getTargetFormat('write_file', 'D:/work/readme.md'), null);
		assert.equal(getTargetFormat('run_command', 'D:/work/test.ps1'), null);
	});
});

describe('antigravity-hooks: guard-generated-md', () => {
	it('同名 .html が存在する .md の write_file / edit_file を deny する', () => {
		const tmp = mkdtempSync(join(tmpdir(), 'ag-genmd-'));
		try {
			writeFileSync(join(tmp, 'spec.html'), '<h1>spec</h1>', 'utf8');
			const mdPath = join(tmp, 'spec.md');

			const resWrite = evaluateGeneratedMdGuard({
				toolCall: { name: 'write_file', args: { Path: mdPath } },
			});
			assert.equal(resWrite.decision, 'deny');

			const resEdit = evaluateGeneratedMdGuard({
				workspacePaths: [tmp],
				toolCall: { name: 'edit_file', args: { Path: 'spec.MD' } },
			});
			assert.equal(resEdit.decision, 'deny');
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('同名 .html が無い .md や .html 自体は allow する', () => {
		const tmp = mkdtempSync(join(tmpdir(), 'ag-genmd-ok-'));
		try {
			const resMd = evaluateGeneratedMdGuard({
				toolCall: { name: 'write_file', args: { Path: join(tmp, 'notes.md') } },
			});
			assert.equal(resMd.decision, 'allow');

			const resHtml = evaluateGeneratedMdGuard({
				toolCall: { name: 'edit_file', args: { Path: join(tmp, 'spec.html') } },
			});
			assert.equal(resHtml.decision, 'allow');
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});
});
