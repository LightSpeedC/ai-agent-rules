// PreToolUse フック: run_command で 引継ぎ*.md を消す・移す・上書きする操作を止める。
// 共通ルール「セッションを引き継ぐ」に基づき、引継ぎファイルを無断で消さないようにする。
import { pathToFileURL } from 'node:url';
import { allow, deny, readHookInput, type AntigravityHookInput } from './common.ts';

const OP_WORD = /(?<![\w\-./\\:])(Remove-Item|ri|rm|del|erase|rd|rmdir|Move-Item|mi|mv|move|Rename-Item|rni|ren|Set-Content|Clear-Content|Out-File|tee)(?![\w-])/gi;
const WRITE_OPS = new Set(['set-content', 'clear-content', 'out-file', 'tee']);
const COMMAND_POSITION = /(?:^|[|;&{(\n]|(?:-c|\/c|-command|xargs|-exec)\s+["']?|\bgit(?:\s+(?:-[cC]\s+(?:"[^"]*"|'[^']*'|\S+)|--?[\w-]+(?:=\S+)?))*)\s*["']?(?:&\s*)?$/i;
const REDIRECT = /(^|[^>\d&])>(?!>)\s*["']?[^\s"'|&;]*引継ぎ[^\s"'|&;]*\.md/;
const HANDOFF_TARGET = /引継ぎ[^\s"'|&;]*\.md/i;

function withoutMessages(command: string): string {
	return command
		.replace(/(\s-m|\s--message)(=|\s*)("(?:[^"\\]|\\.)*"|'[^']*')/g, ' ')
		.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\b/g, ' ');
}

function segmentAt(command: string, index: number): string {
	const seps = /\|\||&&|[|;\n]/g;
	let start = 0;
	let end = command.length;
	for (const m of command.matchAll(seps)) {
		if (m.index + m[0].length <= index) start = m.index + m[0].length;
		else if (m.index >= index) {
			end = m.index;
			break;
		}
	}
	return command.slice(start, end);
}

export function isHandoffDeleteCommand(command: string): boolean {
	if (!HANDOFF_TARGET.test(withoutMessages(command))) return false;

	const c = withoutMessages(command)
		.replace(/(?<![\w-])tee\s+(-a\b|--append\b)/gi, ' ')
		.replace(/Out-File\b[^|;&\n]*-Append\b/gi, ' ');

	if (REDIRECT.test(c)) return true;

	for (const m of c.matchAll(OP_WORD)) {
		if (!COMMAND_POSITION.test(c.slice(0, m.index))) continue;
		const seg = segmentAt(c, m.index);
		if (WRITE_OPS.has(m[1].toLowerCase()) && !HANDOFF_TARGET.test(seg)) continue;
		if (HANDOFF_TARGET.test(seg)) return true;
	}
	return false;
}

export function evaluateHandoffGuard(input: AntigravityHookInput): { decision: 'allow' | 'deny'; reason?: string } {
	if (input.toolCall?.name !== 'run_command') {
		return { decision: 'allow' };
	}
	const cmd = input.toolCall.args?.CommandLine;
	if (typeof cmd !== 'string' || !cmd) {
		return { decision: 'allow' };
	}
	if (isHandoffDeleteCommand(cmd)) {
		return {
			decision: 'deny',
			reason: '引継ぎ*.md を消す・移す・上書きする操作は、利用者の確認なしに実行できません。先に利用者へ確認してください。',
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
	const result = evaluateHandoffGuard(input);
	if (result.decision === 'deny' && result.reason) {
		deny(result.reason);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
