// セッションを開いたとき、足りない skill のリンクを張り、フックの登録の不足を知らせる（課題 i261107-02、決定 514-A）。入口は session-start.ts の引数 setup。
// フックの登録は書かない。登録は動いているセッションにもすぐ効くため、人が中身を見てから足す。
// 揃っていれば何も出さない。直っていないものは、開くたびに知らせる。
// 道具は、呼ばれたときに読み込む。読み込みに失敗しても、もう片方と、ほかの処理は続ける。
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import type { HookInput } from './vault.ts';

const SETUP = resolve(import.meta.dirname, '../../10_setup');
// compact は会話の途中で、揃い方が変わらない
const SOURCES = ['startup', 'resume', 'clear'];

// どのプロジェクトからも流せるコマンド。ホームの下なら、名前を出さず、どのシェルでも二重引用符の中で開ける $HOME で書く
export function command(file: string, home = homedir()): string {
	const path = resolve(SETUP, file);
	const rel = relative(home, path);
	return `node "${(rel.startsWith('..') || isAbsolute(rel) ? path : `$HOME/${rel}`).replaceAll('\\', '/')}"`;
}

// 道具の文は、ホームのパスと設定の値を伏せてある。途中で止まった理由は、最後の ❌ の行にある
function stopped(what: string, lines: string[]): string {
	const why = lines.findLast((line) => line.startsWith('❌'))?.replace(/^❌\s*/, '');
	return `⚠️ ${what}を確かめられなかった: ${why ?? '理由は不明'}`;
}

async function skills(args: string[]): Promise<string[]> {
	const { run } = await import('../../10_setup/link-skills.ts');
	const lines: string[] = [];
	const add = (line: string) => void lines.push(line);
	let result: { linked: string[]; warnings: string[] } | undefined;
	run(args, add, add, { onResult: (r) => { result = r; } });
	// 途中で止まっても、それまでに張った分は知らせる
	if (!result) return [...lines.filter((line) => line.startsWith('✅')).map((line) => `${line} (skill のリンク)`), stopped('skill のリンク', lines)];
	const out: string[] = [];
	if (result.linked.length > 0) out.push(`✅ 足りない skill のリンクを ${result.linked.length} 個張った: ${result.linked.join('・')}`);
	if (result.warnings.length > 0) out.push(`⚠️ skill のリンクに要確認が ${result.warnings.length} 件: ${result.warnings.join(' / ')}`);
	return out;
}

async function hooks(args: string[]): Promise<string[]> {
	const { run } = await import('../../10_setup/register-hooks.ts');
	const lines: string[] = [];
	let result: { missing: string[]; problems: number } | undefined;
	run(args, (line) => void lines.push(line), { onResult: (r) => { result = r; } });
	if (!result) return [stopped('フックの登録', lines)];
	const found: string[] = [];
	if (result.missing.length > 0) found.push(`足りない登録が ${result.missing.length} 個 (${result.missing.join('・')})`);
	if (result.problems > 0) found.push(`要確認が ${result.problems} 件`);
	if (found.length === 0) return [];
	return [`⚠️ フックの登録: ${found.join('、')}。設定は変えていない。内容は ${command('register-hooks.ts')} で見る`];
}

export async function setupCheck(input: HookInput, args: { link?: string[]; hooks?: string[] } = {}): Promise<string[]> {
	if (!SOURCES.includes(input.source ?? '')) return [];
	const out: string[] = [];
	for (const [what, step] of [['skill のリンク', () => skills(args.link ?? [])], ['フックの登録', () => hooks(args.hooks ?? [])]] as const) {
		try {
			out.push(...await step());
		} catch (e) {
			// 例外の文にはホームのパスが入りうるので、code だけを出す
			out.push(`⚠️ ${what}を確かめられなかった: ${(e as NodeJS.ErrnoException)?.code ?? '理由は不明'}`);
		}
	}
	return out;
}
