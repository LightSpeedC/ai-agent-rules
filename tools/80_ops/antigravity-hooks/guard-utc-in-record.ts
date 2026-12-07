// PreToolUse フック: 作業記録 (_config/ の HTML) に、JST を添えない UTC の時刻を書く
// write_file / edit_file を止める。
import { pathToFileURL } from 'node:url';
import { allow, deny, readHookInput, type AntigravityHookInput } from './common.ts';

const FILE_TOOLS = new Set(['write_file', 'edit_file']);

export function isRecordHtml(path: string): boolean {
	const p = path.replaceAll('\\', '/').toLowerCase();
	return p.endsWith('.html') && (p.includes('/_config/') || p.startsWith('_config/'));
}

export function findUtcLine(text: string): string | undefined {
	return text.split(/\r?\n/).find((line) => /\bUTC\b/.test(line) && !/\bJST\b/.test(line));
}

function collectWrittenTexts(args: Record<string, unknown> | undefined): string[] {
	if (!args) return [];
	const texts: string[] = [];

	for (const key of ['Content', 'CodeContent', 'content', 'Replacement', 'ReplacementContent', 'new_string']) {
		if (typeof args[key] === 'string') texts.push(args[key] as string);
	}

	for (const arrKey of ['Edits', 'ReplacementChunks']) {
		const arr = args[arrKey];
		if (Array.isArray(arr)) {
			for (const item of arr) {
				if (item && typeof item === 'object') {
					const obj = item as Record<string, unknown>;
					for (const k of ['Replacement', 'ReplacementContent', 'new_string']) {
						if (typeof obj[k] === 'string') texts.push(obj[k] as string);
					}
				}
			}
		}
	}

	return texts;
}

export function evaluateUtcInRecordGuard(input: AntigravityHookInput): { decision: 'allow' | 'deny'; reason?: string } {
	const toolName = input.toolCall?.name;
	if (!toolName || !FILE_TOOLS.has(toolName)) {
		return { decision: 'allow' };
	}

	const args = input.toolCall?.args;
	const rawPath = args?.Path ?? args?.TargetFile ?? args?.file_path;
	if (typeof rawPath !== 'string' || !isRecordHtml(rawPath)) {
		return { decision: 'allow' };
	}

	for (const text of collectWrittenTexts(args)) {
		const line = findUtcLine(text);
		if (line !== undefined) {
			return {
				decision: 'deny',
				reason: `作業記録の時刻は JST で書く。UTC の出力は JST に換算してから書く。生の UTC を写すときは、同じ行に JST を添える (共通ルール「会話中で日時を報告するときはJST」)。該当の行: ${line.trim().slice(0, 120)}`,
			};
		}
	}

	return { decision: 'allow' };
}

async function main(): Promise<void> {
	const input = await readHookInput();
	if (!input) {
		allow();
		return;
	}
	const result = evaluateUtcInRecordGuard(input);
	if (result.decision === 'deny' && result.reason) {
		deny(result.reason);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
