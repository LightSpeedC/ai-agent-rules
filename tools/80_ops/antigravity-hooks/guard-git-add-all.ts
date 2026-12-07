// PreToolUse フック: run_command で一括の git add (-A・--all・.) と git commit -a、
// パスを -- <パス> で名指ししない git commit を止める。
import { pathToFileURL } from 'node:url';
import { allow, deny, readHookInput, type AntigravityHookInput } from './common.ts';

function words(segment: string): string[] {
	const out: string[] = [];
	const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
	for (const m of segment.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
	return out;
}

function segments(command: string): string[] {
	const out: string[] = [];
	const re = /"(?:[^"\\]|\\.)*"|'[^']*'|&&|\|\||[;|\n]|[^"';|&\n]+|&/g;
	let cur = '';
	for (const m of command.matchAll(re)) {
		if (/^(&&|\|\||[;|\n])$/.test(m[0])) {
			out.push(cur);
			cur = '';
		} else {
			cur += m[0];
		}
	}
	out.push(cur);
	return out;
}

export function checkGitCommand(command: string): string | undefined {
	for (const segment of segments(command)) {
		const w = words(segment.trim());
		if ((w[0] ?? '').split(/[\\/]/).pop()?.replace(/\.exe$/i, '') !== 'git') continue;

		let i = 1;
		while (w[i] === '-C' || w[i] === '-c') i += 2;
		const sub = w[i];
		const args = w.slice(i + 1);

		if (sub === 'add') {
			const dd = args.indexOf('--');
			const opts = dd < 0 ? args : args.slice(0, dd);
			const paths = dd < 0 ? args.filter((a) => !a.startsWith('-')) : args.slice(dd + 1);
			if (opts.includes('-A') || opts.includes('--all') || paths.some((p) => p === '.' || p === './')) {
				return 'git add の一括 (-A・--all・.) は使わない。載せるファイルを git add <パス>… で名指しする (共通ルール「修正は1点ずつ、確認を重視」)。';
			}
		}

		if (sub === 'commit') {
			const dd = args.indexOf('--');
			const opts = dd < 0 ? args : args.slice(0, dd);
			if (opts.some((a) => a === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a))) {
				return 'git commit -a は使わない。載せるファイルを git add <パス>… で名指しする (共通ルール「修正は1点ずつ、確認を重視」)。';
			}
			if (dd < 0 || dd === args.length - 1) {
				return 'git commit は、載せるファイルを -- <パス>… で名指しする (git commit -m … -- <パス>…)。名指しすると、git mv などが先に stage したものが混ざらない (共通ルール「修正は1点ずつ、確認を重視」)。';
			}
		}
	}
	return undefined;
}

export function evaluateGitAddAllGuard(input: AntigravityHookInput): { decision: 'allow' | 'deny'; reason?: string } {
	if (input.toolCall?.name !== 'run_command') {
		return { decision: 'allow' };
	}
	const cmd = input.toolCall.args?.CommandLine;
	if (typeof cmd !== 'string' || !cmd) {
		return { decision: 'allow' };
	}
	const reason = checkGitCommand(cmd);
	if (reason) {
		return { decision: 'deny', reason };
	}
	return { decision: 'allow' };
}

async function main(): Promise<void> {
	const input = await readHookInput();
	if (!input) {
		allow();
		return;
	}
	const result = evaluateGitAddAllGuard(input);
	if (result.decision === 'deny' && result.reason) {
		deny(result.reason);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
