// PreToolUse フック: Bash の cd (pushd) を止める (課題 i261109-02)。
// Bash ツールの cd は、移った先が以降の呼び出しにも残る。共通ルール「シェル実行ルール」で禁じているが 2 回破った。
// 判定は、区切り (&& || ; | 改行) ごとに先頭の語を見る。引用符の中 (メッセージ等) では区切らない。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { readInput, type HookInput } from './vault.ts';
import { REPEAT_PREFIX, repeatedRecently } from './repeat-note.ts';

// 区切り (&& || ; | 改行) で分ける。引用符の中では分けない
function segments(command: string): string[] {
	const out: string[] = [];
	const re = /"(?:[^"\\]|\\.)*"|'[^']*'|&&|\|\||[;|\n]|[^"';|&\n]+|&/g;
	let cur = '';
	for (const m of command.matchAll(re)) {
		if (/^(&&|\|\||[;|\n])$/.test(m[0])) { out.push(cur); cur = ''; } else cur += m[0];
	}
	out.push(cur);
	return out;
}

function hasCd(command: string): boolean {
	return segments(command).some((s) => /^\(*\s*(cd|pushd)(\s|$)/.test(s.trim()));
}

// 先頭が「cd X && 残り」の形なら、書き直した後のコマンドの案内を返す (課題 i261218-01)。それ以外は空
function rewrite(command: string): string {
	const m = /^\(*\s*(?:cd|pushd)\s+("[^"]*"|'[^']*'|[^\s&;|]+)\s*&&\s*([\s\S]+)$/.exec(command.trim());
	if (!m) return '';
	const [, path, rest] = m;
	const git = /^git\s+([\s\S]+)$/.exec(rest.trim());
	if (git) return ` 書き直し: git -C ${path} ${git[1]}`;
	return ` 書き直し: ${path} を絶対パスのまま、各コマンドの引数に渡す。`;
}

const data = (await readInput()) as HookInput & { tool_name?: string; tool_input?: { command?: string } };
if (data.tool_name !== 'Bash') process.exit(0);
const command = data.tool_input?.command ?? '';
if (!hasCd(command)) process.exit(0);

const note = repeatedRecently('bash-cd', data.transcript_path) ? `${REPEAT_PREFIX} ` : '';
console.log(JSON.stringify({
	hookSpecificOutput: {
		hookEventName: 'PreToolUse',
		permissionDecision: 'deny',
		permissionDecisionReason: `${note}Bash で cd しない。移った先が以降の呼び出しにも残る。対象は絶対パスで渡すか、git は git -C <パス> を使う (共通ルール「シェル実行ルール」)。${rewrite(command)}`,
	},
}));
