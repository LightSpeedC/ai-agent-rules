// Stop フック: 応答に書いた選択肢の番号 (NNN-A) が、issue choice next の予約や
// decisions に無ければ知らせる。無限ループ防止のため、allow(reason) で通知する。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allow, findBase, readHookInput, type AntigravityHookInput } from './common.ts';

const CODE = [/^ {0,3}```.*$[\s\S]*?(^ {0,3}```[ \t]*$|(?![\s\S]))/gm, /`[^`\n]*`/g, /^ {0,3}>.*$/gm, /「[^」\n]*」/g];
const CHOICE = /(?<![\w-])(\d{1,4})-[A-Z](?![\w-])/g;

export function choiceNumbers(text: string): string[] {
	let prose = text;
	for (const part of CODE) prose = prose.replace(part, ' ');
	return [...new Set([...prose.matchAll(CHOICE)].map((m) => m[1]))];
}

function readText(path: string): string {
	try {
		return readFileSync(path, 'utf8');
	} catch {
		return '';
	}
}

function listDir(path: string): string[] {
	try {
		return readdirSync(path);
	} catch {
		return [];
	}
}

export function knownNumbers(projectDir: string, uuid: string): Set<string> {
	const known = new Set<string>();
	const top = process.env.AI_AGENT_TOOLS_NUMBERS_DIR ?? join(homedir(), '.ai-agent-tools', 'numbers');
	for (const dir of listDir(top).filter((name) => name.startsWith(`uuid_${uuid}_`))) {
		for (const n of listDir(join(top, dir, 'choices'))) known.add(n);
	}
	const decisions = join(projectDir, 'notes/40_issues/decisions');
	for (const file of listDir(decisions).filter((name) => name.endsWith('.md'))) {
		const content = readText(join(decisions, file));
		for (const m of content.matchAll(/(\d{1,4})-[A-Z]/g)) known.add(m[1]);
		for (const m of content.matchAll(/^title: *(\d{1,4}):/gm)) known.add(m[1]);
		for (const m of content.matchAll(/:[\w.-]+:(\d{1,4})(?![\d-])/g)) known.add(m[1]);
	}
	return known;
}

export function extractLastAssistantText(transcriptPath: string): string {
	const raw = readText(transcriptPath);
	if (!raw) return '';
	const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
	for (let i = lines.length - 1; i >= 0; i--) {
		try {
			const entry = JSON.parse(lines[i]) as Record<string, unknown>;
			if (entry.role === 'assistant' || entry.type === 'assistant') {
				if (typeof entry.content === 'string') return entry.content;
				if (typeof entry.text === 'string') return entry.text;
			}
			const msg = entry.message as Record<string, unknown> | undefined;
			if (msg && msg.role === 'assistant') {
				if (typeof msg.content === 'string') return msg.content;
				if (Array.isArray(msg.content)) {
					return msg.content
						.filter((c): c is { type?: string; text?: string } => Boolean(c && typeof c === 'object'))
						.map((c) => c.text ?? '')
						.join('\n');
				}
			}
		} catch {
			// skip malformed line
		}
	}
	return '';
}

export function checkChoiceNumbers(input: AntigravityHookInput): string | undefined {
	const baseDir = findBase(input.workspacePaths);
	if (!baseDir) return undefined;

	const uuidPath = join(baseDir, 'notes/40_issues/items/project-uuid.txt');
	if (!existsSync(uuidPath)) return undefined;

	const uuidMatch = readText(uuidPath).match(/^(?:project_)?uuid:\s*([0-9a-f-]+)/mi);
	if (!uuidMatch) return undefined;

	const text = input.transcriptPath ? extractLastAssistantText(input.transcriptPath) : '';
	if (!text) return undefined;

	const used = choiceNumbers(text);
	if (used.length === 0) return undefined;

	const known = knownNumbers(baseDir, uuidMatch[1]);
	const unknown = used.filter((n) => !known.has(n));
	if (unknown.length === 0) return undefined;

	return `選択肢の番号 (${unknown.join(', ')}) が issue choice next の予約および decisions に見つかりません。番号は issue choice next で予約してから使ってください。`;
}

async function main(): Promise<void> {
	const input = await readHookInput();
	if (!input) {
		allow();
		return;
	}
	const warning = checkChoiceNumbers(input);
	if (warning) {
		allow(warning);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
