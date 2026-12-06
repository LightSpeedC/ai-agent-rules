// PostToolUse フック: write_file / edit_file で ps1・html・cmd・bat を書いた直後に、
// convert-encoding で文字コードと改行を揃える。
import { spawnSync } from 'node:child_process';
import { basename, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allow, masked, readHookInput, type AntigravityHookInput } from './common.ts';

const TARGET: Record<string, string> = { '.ps1': 'ps1', '.html': 'html', '.cmd': 'cmd', '.bat': 'cmd' };
const FILE_TOOLS = new Set(['write_file', 'edit_file']);

export function getTargetFormat(toolName?: string, filePath?: unknown): { path: string; format: string } | null {
	if (!toolName || !FILE_TOOLS.has(toolName)) return null;
	if (typeof filePath !== 'string' || filePath === '' || filePath.includes('"')) return null;
	const format = TARGET[extname(filePath).toLowerCase()];
	if (!format) return null;
	return { path: filePath, format };
}

export function runConvertEncoding(filePath: string, format: string): { ok: boolean; reason?: string } {
	const r = spawnSync(`convert-encoding "${filePath}" --to ${format}`, {
		shell: true,
		encoding: 'utf8',
		timeout: 30000,
	});
	if (r.status === 0) return { ok: true };

	const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
	const last = output.split(/\r?\n/).filter((line) => line.trim() !== '').pop() ?? '';
	const reason = last ? masked(last) : (r.error ? '起動できない' : `終了コード ${r.status}`);
	return { ok: false, reason };
}

export function handleAfterWrite(input: AntigravityHookInput): { decision: 'allow'; reason?: string } {
	const target = getTargetFormat(input.toolCall?.name, input.toolCall?.args?.Path);
	if (!target) return { decision: 'allow' };

	const res = runConvertEncoding(target.path, target.format);
	if (!res.ok) {
		return {
			decision: 'allow',
			reason: `❌ ${basename(target.path)} の文字コードを ${target.format} に揃えられなかった（書き換えなし）: ${res.reason}`,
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
	const result = handleAfterWrite(input);
	allow(result.reason);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
