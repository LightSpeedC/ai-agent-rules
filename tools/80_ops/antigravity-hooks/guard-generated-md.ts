// PreToolUse フック: write_file / edit_file で html2md の生成物 (.md) を直接書き換えるのを止める。
// 同じフォルダに同名の .html (正本) が存在する場合に deny する。
import { existsSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allow, deny, readHookInput, type AntigravityHookInput } from './common.ts';

const FILE_TOOLS = new Set(['write_file', 'edit_file']);

export function evaluateGeneratedMdGuard(input: AntigravityHookInput): { decision: 'allow' | 'deny'; reason?: string } {
	const toolName = input.toolCall?.name;
	if (!toolName || !FILE_TOOLS.has(toolName)) {
		return { decision: 'allow' };
	}

	const args = input.toolCall?.args;
	const rawPath = args?.Path ?? args?.TargetFile ?? args?.file_path;
	if (typeof rawPath !== 'string' || !rawPath || !/\.md$/i.test(rawPath)) {
		return { decision: 'allow' };
	}

	const baseDir = input.workspacePaths?.[0] || process.cwd();
	const absPath = isAbsolute(rawPath) ? rawPath : resolve(baseDir, rawPath);
	const htmlPath = absPath.replace(/\.md$/i, '.html');

	if (existsSync(htmlPath)) {
		return {
			decision: 'deny',
			reason: `この .md は html2md の生成物。正本の ${basename(htmlPath)} を直して、html2md で作り直す (共通ルール「HTML→Markdown 変換ルール」)。`,
		};
	}

	return { decision: 'allow' };
}

async function main(): Promise<void> {
	const input = await readHookInput();
	if (!input) {
		allow();
		return;
	}
	const result = evaluateGeneratedMdGuard(input);
	if (result.decision === 'deny' && result.reason) {
		deny(result.reason);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
