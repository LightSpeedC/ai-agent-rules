// このリポジトリの skills/light-* のうち、~/.claude/skills にリンクが無いものを張る (課題 i261107-02、決定 511-A)。
// 使い方: node tools/10_setup/link-skills.ts [--dry-run] [--src <フォルダ>] [--dest <フォルダ>]
// --dest が無ければ、環境変数 CLAUDE_CONFIG_DIR (Claude Code の設定の置き場) の下、それも無ければ ~/.claude の下に張る。
// 何度流しても同じ結果になる。既にあるものは、リンク先が違っていても変えず、知らせるだけにする (手で置いたものを消さないため)。
// 終了コード: 0 = 揃った (--dry-run では、足りないだけなら 0)、1 = 要確認がある・張れない、2 = 引数の誤り
import { lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

type Log = (line: string) => void;
// onResult は、途中で止まらずに終わったときだけ呼ぶ。beforeLink は、試験で、張る直前の割り込みを作るための口
export type RunOptions = { onResult?: (r: { linked: string[]; warnings: string[] }) => void; beforeLink?: (from: string, to: string) => void };

const PREFIX = 'light-';
const WINDOWS = process.platform === 'win32';

// ホームのパスを ~ に伏せる。Windows は大小の違う書き方でも同じ場所なので、区別しない
function mask(text: string): string {
	const home = homedir().replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return text.replace(/\\+/g, '/').replace(new RegExp(home, WINDOWS ? 'gi' : 'g'), '~');
}

function samePath(a: string, b: string): boolean {
	const fold = (p: string) => (WINDOWS ? resolve(p).toLowerCase() : resolve(p));
	return fold(a) === fold(b);
}

function isDirectory(path: string): boolean {
	return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function hasSkill(dir: string): boolean {
	try {
		return statSync(join(dir, 'SKILL.md')).isFile();
	} catch {
		// 権限が無い・輪になったリンクも、1 個だけの失敗として扱い、残りを続ける
		return false;
	}
}

// リンクそのものの状態。existsSync は切れたリンクを「無い」と答えるため使わない
function entry(path: string) {
	return lstatSync(path, { throwIfNoEntry: false });
}

// 既にあるものが、張りたいリンクと同じなら undefined。違えば、その理由
function mismatch(to: string, from: string): string | undefined {
	let actual: string;
	try {
		actual = realpathSync.native(to);
	} catch {
		return 'リンクが切れている。変えていない';
	}
	if (!samePath(actual, from)) return `別のものがある (${mask(actual)})。変えていない`;
	// 実体は同じでも、subst のドライブを通るリンクは、ドライブが消えると切れる
	if (entry(to)?.isSymbolicLink()) {
		const link = readlinkSync(to);
		if (!samePath(link, from)) return `リンク先が実体のパスでない (${mask(link)})。変えていない`;
	}
	return undefined;
}

function main(args: string[], log: Log, logError: Log, opts: RunOptions): number {
	let values: { 'dry-run'?: boolean; src?: string; dest?: string };
	try {
		values = parseArgs({ args, options: { 'dry-run': { type: 'boolean' }, src: { type: 'string' }, dest: { type: 'string' } } }).values;
		// 空のまま resolve すると、いまのフォルダになる
		if (values.src === '' || values.dest === '') throw new Error('--src・--dest の値が空');
	} catch (e) {
		logError(`引数の誤り: ${mask((e as Error).message)}`);
		return 2;
	}
	const dryRun = values['dry-run'] ?? false;
	const repo = resolve(import.meta.dirname, '../..');
	// worktree の .git はファイル。worktree を消すとリンクが切れるため、本体から流させる
	if (values.src === undefined && entry(join(repo, '.git'))?.isFile()) {
		logError('❌ worktree の中から流している。worktree を消すとリンクが切れるため、本体のフォルダから流す');
		return 1;
	}
	const srcArg = resolve(values.src ?? join(repo, 'skills'));
	const dest = resolve(values.dest ?? join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills'));

	// subst のドライブ (W: 等) は再起動で消えるため、実体のパスで張る
	const src = isDirectory(srcArg) ? realpathSync.native(srcArg) : undefined;
	const names = src === undefined ? [] : readdirSync(src).filter((name) => name.startsWith(PREFIX) && hasSkill(join(src, name))).sort();
	if (src === undefined || names.length === 0) {
		logError(`❌ SKILL.md を持つ light-* が無い: ${mask(srcArg)}`);
		return 1;
	}
	if (entry(dest) && !isDirectory(dest)) {
		logError(`❌ 置き先がフォルダでない (ファイルか、切れたリンク): ${mask(dest)}`);
		return 1;
	}

	const linked: string[] = [];
	let kept = 0;
	const warnings: string[] = [];
	const warn = (name: string, reason: string) => {
		warnings.push(`${name}: ${reason}`);
		log(`⚠️ ${name}: ${reason}`);
	};
	const keep = (name: string, to: string, from: string) => {
		const reason = mismatch(to, from);
		if (reason === undefined) kept++;
		else warn(name, reason);
	};

	for (const name of names) {
		// 元の skill 自体がリンクでも、張る値と次の回に比べる値が同じになるよう、実体で揃える
		const from = realpathSync.native(join(src, name));
		const to = join(dest, name);
		if (entry(to)) {
			keep(name, to, from);
			continue;
		}
		if (dryRun) {
			linked.push(name);
			log(`足りない: ${name}`);
			continue;
		}
		try {
			mkdirSync(dest, { recursive: true });
			opts.beforeLink?.(from, to);
			symlinkSync(from, to, 'dir');
		} catch (e) {
			const code = (e as NodeJS.ErrnoException).code;
			// 同時に開いた別のセッションが、見てから張るまでの間に張った
			if (code === 'EEXIST' && entry(to)) {
				keep(name, to, from);
				continue;
			}
			warn(name, code === 'EPERM' ? '権限が足りず張れない。Windows の開発者モードを有効にするか、管理者で流す' : `張れない (${mask((e as Error).message)})`);
			continue;
		}
		if (!hasSkill(to)) {
			warn(name, '張ったが、リンク越しに SKILL.md が見えない');
			continue;
		}
		linked.push(name);
		log(`✅ 張った: ${name}`);
	}

	// 元に無くなった skill のリンク。本物のフォルダは利用者が自分で置いたものなので、見ない
	if (isDirectory(dest)) {
		for (const name of readdirSync(dest)) {
			if (name.startsWith(PREFIX) && !names.includes(name) && entry(join(dest, name))?.isSymbolicLink()) warn(name, '元に無い skill のリンクが残っている。消していない');
		}
	}

	log(`${dryRun ? '足りない' : '張った'}: ${linked.length} 個 / そのまま: ${kept} 個 / 要確認: ${warnings.length} 個 (元 ${names.length} 個、置き先 ${mask(dest)})`);
	opts.onResult?.({ linked, warnings });
	return warnings.length > 0 ? 1 : 0;
}

export function run(args: string[], log: Log, logError: Log, opts: RunOptions = {}): number {
	try {
		return main(args, log, logError, opts);
	} catch (e) {
		// 例外をそのまま出すと、ホームのパスが伏せられない
		logError(`❌ 途中で止まった: ${mask((e as Error).message)}`);
		return 1;
	}
}

const isMain = (import.meta as { main?: boolean }).main ?? basename(process.argv[1] ?? '') === 'link-skills.ts';
if (isMain) process.exitCode = run(process.argv.slice(2), (s) => console.log(s), (s) => console.error(s));
