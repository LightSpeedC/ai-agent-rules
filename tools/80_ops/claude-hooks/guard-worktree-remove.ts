// PreToolUse フック: 変更の残る worktree を、強制で消す操作を止める (課題 i261230-01、file-manager の依頼 m261230-1p)。
// 子セッションが、要らないと自分で判断して git worktree remove --force で変更を消し、報告は消した後だった。文章のルールだけでは止まらなかった。
// 決定 525-A (止めた後に、利用者本人が「<フォルダ名> を消して」と書いたときだけ通す)・526-A (Remove-Item・rm などで直に消す形も止める)。
// 変更 0 件なら通す。対象と分かる前の失敗は通し、分かった後の失敗は、確かめられなかったとして止める。
// 範囲外: git clean・find -delete・robocopy /MIR・.NET や node の API・スクリプトファイルの中の削除・シェル以外の片付けの道具・.gitignore で除外したファイル。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { readInput, type HookInput } from './vault.ts';

// piped: 前の区切りから | で受けている。blocks: かっこの中の字、subs: それを読んだもの
type Segment = { words: string[]; piped: boolean; blocks: string[]; subs: Segment[][] };
// must: worktree の置き場が出なくても止める
type Target = { dir: string } | { unreadable: string; must?: boolean };
// 変数の由来。value: 決まった文字列。values: ループで 1 つずつ入る、決まった文字列。無ければ、hint = 元に worktree の置き場が出る、loop = 1 つずつ入る変数
type Vars = Map<string, { value?: string; values?: string[]; hint?: boolean; loop?: boolean }>;

const DELETE_COMMANDS = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir']);
const SHELLS = new Set(['bash', 'sh', 'psh', 'powershell', 'pwsh', 'cmd']);
const CD_COMMANDS = new Set(['cd', 'chdir', 'sl', 'set-location', 'pushd', 'push-location']);
const PRINT_COMMANDS = new Set(['echo', 'printf', 'write-output', 'write-host', 'grep', 'rg', 'select-string']);
// コマンドの前に付く語
const PREFIXES = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', 'time', 'sudo', 'env', 'command', 'nohup', 'xargs', '!']);
const WORKTREE_HINT = /(^|[\\/"'\s])_wt($|[\\/"'\s*])|worktrees/i;
const SCAN_DEPTH = 3;
const SCAN_LIMIT = 20000;
let scanLimit = SCAN_LIMIT;
// 渡す側で絞っている印。絞ったものは、フォルダを丸ごと消す形ではない
const FILTER = /^(-i?name|-i?path|-i?regex|-filter|-include|-exclude|-file|-type|-size|-[mac]time|-newer\w*|where-object|where|\?)$/i;
// settings.json の timeout (15 秒) より先に、自分で打ち切って止める
const LIMIT_MS = 11000;
let deadline = 0;

const commandName = (w?: string): string => (w ? basename(w.replace(/\\/g, '/')).replace(/\.(exe|cmd|ps1)$/i, '').toLowerCase() : '');

// 開きかっこ (at) に対応する閉じかっこの位置。引用符の中は数えない
function closing(s: string, at: number): number {
	const open = s[at];
	const close = open === '(' ? ')' : '}';
	let depth = 0;
	for (let i = at; i < s.length; i++) {
		if (s[i] === "'" || s[i] === '"') {
			const end = s.indexOf(s[i], i + 1);
			if (end < 0) return s.length;
			i = end;
		} else if (s[i] === open) depth++;
		else if (s[i] === close && --depth === 0) return i;
	}
	return s.length;
}

// 引用符を見て語に分け、; | & 改行 で区切る。かっこの中は、別の列 (subs) として読む
function parse(source: string, ps: boolean): Segment[] {
	let s = source.replace(/\r\n/g, '\n');
	if (ps) s = s.replace(/@(['"])\n[\s\S]*?\n\1@/g, ' "" ').replace(/`\n/g, ' ');
	else s = s.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, '$3').replace(/\\\n/g, ' ');
	const escape = ps ? '`' : '\\';
	const segments: Segment[] = [];
	let word: string | null = null;
	const blank = (piped: boolean): Segment => ({ words: [], piped, blocks: [], subs: [] });
	let now = blank(false);
	const endWord = (): void => {
		if (word !== null) now.words.push(word);
		word = null;
	};
	const endSegment = (piped: boolean): void => {
		endWord();
		if (now.words.length > 0 || now.subs.length > 0) segments.push(now);
		now = blank(piped);
	};
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === "'" || c === '"') {
			word ??= '';
			for (i++; i < s.length && s[i] !== c; i++) {
				if (c === '"' && s[i] === escape && (ps || /["\\$`]/.test(s[i + 1] ?? ''))) i++;
				word += s[i] ?? '';
			}
		} else if (c === escape && i + 1 < s.length) {
			word = (word ?? '') + s[++i];
		} else if (c === '{' && (s[i - 1] === '$' || (!ps && /\S/.test(s[i + 1] ?? ' ')))) {
			// ${x}・{a,b}・{} は、語の一部
			const end = closing(s, i);
			word = (word ?? '') + s.slice(i, end + 1);
			i = end;
		} else if (c === '(' || c === '{') {
			const end = closing(s, i);
			const inner = s.slice(i + 1, end);
			now.subs.push(parse(inner, ps));
			now.blocks.push(inner);
			// foreach($d in …) のように空白が無くても、語とかっこを分ける
			if (word !== null && /^(for|foreach|if|elseif|while|until|switch)$/i.test(word)) endWord();
			// $( )・@( )・引数の ( ) は、読み取れない語になる
			if (c === '(' && (word !== null || now.words.length > 0)) word = `${word ?? ''}$(${inner})`;
			i = end;
		} else if (c === '#' && word === null) {
			while (i + 1 < s.length && s[i + 1] !== '\n') i++;
		} else if (c === '|') {
			const or = s[i + 1] === '|';
			if (or) i++;
			endSegment(!or);
		} else if (c === '&' && (s[i - 1] === '>' || s[i + 1] === '>')) {
			// 2>&1・&> はリダイレクト
			word = (word ?? '') + c;
		} else if (c === '\n' && now.piped && word === null && now.words.length === 0 && now.subs.length === 0) {
			// | の後の改行は、続き
		} else if (/[;&\n)}]/.test(c)) {
			endSegment(false);
		} else if (/\s/.test(c) || (ps && c === ',')) {
			endWord();
		} else {
			word = (word ?? '') + c;
		}
	}
	endSegment(false);
	return segments;
}

// コマンドの前に付く語 (do・then・X=1・timeout 10・xargs -r・$r =) を飛ばす
function stripPrefix(words: string[]): string[] {
	let i = 0;
	for (;;) {
		const t = words[i] ?? '';
		if (PREFIXES.has(t.toLowerCase()) || /^\w+=/.test(t)) {
			i++;
			if (t !== 'xargs' && t !== 'env' && t !== 'sudo') continue;
			while (words[i]?.startsWith('-')) i += /^-[nIPLsdu]$/.test(words[i]) ? 2 : 1;
		} else if (t === 'timeout') i += 2;
		else if (/^\$[\w:]+$/.test(t) && words[i + 1] === '=') i += 2;
		else return words.slice(i);
	}
}

const VARIABLE = /\$(?:\{(\w+)\}|(\w+))/g;

// 決まった文字列の入った変数を、値に置き換える
function expand(text: string, vars: Vars): string {
	return text.replace(VARIABLE, (all, a, b) => vars.get((a ?? b).toLowerCase())?.value ?? all);
}

// ループで入る変数も、決まった文字列なら 1 つずつに広げる
function expandAll(text: string, vars: Vars): string[] {
	const t = expand(text, vars);
	for (const m of t.matchAll(VARIABLE)) {
		const values = vars.get((m[1] ?? m[2]).toLowerCase())?.values;
		if (values) return values.flatMap((v) => expandAll(t.slice(0, m.index) + v + t.slice(m.index + m[0].length), vars)).slice(0, 200);
	}
	return [t];
}

// 決まった文字列だけの並びなら、その一覧
function literals(words: string[], vars: Vars): string[] | undefined {
	const list = words.map((w) => expand(w, vars));
	return list.length > 0 && list.every((w) => !/[$`{]/.test(w)) ? list : undefined;
}

// 変数に入れた値の由来を覚える
function remember(segment: Segment, vars: Vars, from: Segment[]): void {
	const source = from.flatMap((s) => [...s.words, ...s.blocks]).join(' ');
	let w = segment.words;
	if (/^(export|local|declare|typeset|readonly)$/.test(w[0] ?? '')) w = w.slice(1).filter((x) => !x.startsWith('-'));
	const set = (name: string, rest: string[]): void => {
		const text = expand([...rest, ...segment.blocks].join(' '), vars);
		const value = rest.length === 1 && segment.blocks.length === 0 ? text : undefined;
		vars.set(name.toLowerCase(), value !== undefined && !/[$`]/.test(value) ? { value } : { hint: hinted(text, vars) });
	};
	const direct = /^\$?(\w+)=(.*)$/s.exec(w[0] ?? '');
	if (direct) set(direct[1], [direct[2], ...(w[0].startsWith('$') ? w.slice(1) : [])]);
	else if (/^\$\w+$/.test(w[0] ?? '') && w[1] === '=') set(w[0].slice(1), w.slice(2));
	else if (w[0] === 'for' && w[2] === 'in') vars.set(w[1].toLowerCase(), { values: segment.blocks.length === 0 ? literals(w.slice(3), vars) : undefined, hint: hinted([...w.slice(3), ...segment.blocks].join(' '), vars), loop: true });
	const each = /^\s*\$(\w+)\s+in\s+([\s\S]+)$/i.exec(segment.blocks[0] ?? '');
	if (/^foreach$/i.test(w[0] ?? '') && each) {
		// 引用符で始まる並び ('a','b'・@('a','b')) だけを、決まった文字列とみる。それ以外はコマンド
		const list = each[2].trim().replace(/^@\(([\s\S]*)\)$/, '$1').trim();
		const parsed = /^['"]/.test(list) ? parse(list, true) : [];
		vars.set(each[1].toLowerCase(), { values: parsed.length === 1 && parsed[0].subs.length === 0 ? literals(parsed[0].words, vars) : undefined, hint: hinted(each[2], vars), loop: true });
	}
	const read = stripPrefix(w);
	if (read[0] === 'read') for (const name of read.slice(1)) if (/^\w+$/.test(name)) vars.set(name.toLowerCase(), { hint: hinted(source, vars), loop: true });
	// 'a/x','b/x' | ForEach-Object { … $_ … } の形。パスの形の語だけなら、決まった文字列とみる
	const given = from.length === 1 && from[0].subs.length === 0 && from[0].words.every((x) => /[\\/]/.test(x)) ? literals(from[0].words, vars) : undefined;
	if (source) for (const name of ['_', 'psitem']) vars.set(name, { values: given, hint: hinted(source, vars), loop: true });
}

// 字か、その中の変数の元に、worktree の置き場が出るか
function hinted(text: string, vars: Vars): boolean {
	return WORKTREE_HINT.test(expand(text, vars)) || [...text.matchAll(VARIABLE)].some((m) => vars.get((m[1] ?? m[2]).toLowerCase())?.hint);
}

// 読み取れない語を、止める理由にするか。ふつうの rm $x まで止めないよう、worktree の置き場から来たものだけにする。
// 1 つずつ入る変数の後が決まった名前 ($d/target) なら、worktree の中の一部とみる
function suspicious(text: string, vars: Vars): boolean {
	if (!hinted(text, vars)) return false;
	const names = [...text.matchAll(VARIABLE)].map((m) => vars.get((m[1] ?? m[2]).toLowerCase()));
	const partial = /[\\/][\w.-]+$/.test(text) && names.length > 0 && names.every((v) => v?.loop) && !WORKTREE_HINT.test(text);
	return !partial;
}

// 語をパスにする。変数などで読み取れなければ null
function toPath(text: string, base: string | null, vars: Vars): string | null {
	let t = expand(text, vars).replace(/^(~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=$|[\\/])/i, () => homedir());
	if (/[$`{]|%\w+%/.test(t)) return null;
	if (process.platform === 'win32') t = t.replace(/^\/([a-z])(?=$|\/)/i, '$1:/').replace(/^([a-z]:)$/i, '$1/');
	if (isAbsolute(t)) return resolve(t);
	return base === null ? null : resolve(base, t);
}

function isDirectory(path: string): boolean {
	try {
		return lstatSync(path).isDirectory();
	} catch {
		return false;
	}
}

const same = (p: string): string => {
	let r = p;
	try {
		r = realpathSync.native(p);
	} catch {
		// 無いパスは、そのまま比べる
	}
	r = r.replace(/\\/g, '/').replace(/\/+$/, '');
	return process.platform === 'win32' ? r.toLowerCase() : r;
};

// worktree なら、本体の .git の場所を返す。submodule は /modules/ なので外れる
function mainGitDir(dir: string): string | null {
	try {
		const file = join(dir, '.git');
		if (!statSync(file).isFile()) return null;
		const m = /^gitdir:\s*(.+?)[\\/]worktrees[\\/][^\\/]+\s*$/.exec(readFileSync(file, 'utf8'));
		return m ? resolve(dir, m[1]) : null;
	} catch {
		return null;
	}
}

// 消すフォルダ自身と、その中 (深さ SCAN_DEPTH まで) の worktree。本体ごと消えるものは数えない。見きれなければ、読み取れないものとして返す
function worktreesIn(top: string): Target[] {
	const found: Target[] = [];
	let left = scanLimit;
	let level = [top];
	for (let depth = 0; level.length > 0; depth++) {
		const next: string[] = [];
		for (const dir of level) {
			if (--left < 0 || Date.now() > deadline) return [...found, { unreadable: `${basename(top)} の中が多く、見きれない`, must: true }];
			const main = mainGitDir(dir);
			if (main) {
				if (!`${same(main)}/`.startsWith(`${same(top)}/`)) found.push({ dir });
				continue;
			}
			if (depth >= SCAN_DEPTH) continue;
			try {
				for (const e of readdirSync(dir, { withFileTypes: true })) {
					if (e.isDirectory() && e.name !== '.git' && e.name !== 'node_modules') next.push(join(dir, e.name));
				}
			} catch {
				// 読めないフォルダは、飛ばす
			}
		}
		level = next;
	}
	return found;
}

function git(cwd: string, args: string[]): string | null {
	const env = { ...process.env };
	for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/i.test(k)) delete env[k];
	const timeout = deadline - Date.now();
	if (timeout <= 0) return null;
	const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.quotepath=false', '-C', cwd, ...args], { encoding: 'utf8', timeout, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
	return r.error || r.status !== 0 ? null : r.stdout;
}

// git worktree remove のパス。git は、パスとして読む前に、一覧との末尾の一致を見る (2026-12-30 に実測)。決まらなければ、git が断るので空にする
function gitTarget(text: string, base: string | null, vars: Vars): Target[] {
	const path = toPath(text, base, vars);
	if (!path || /[*?]/.test(path)) return [{ unreadable: text }];
	const tail = `/${text.replace(/\\/g, '/').replace(/\/+$/, '')}`.toLowerCase();
	const list = (base && git(base, ['worktree', 'list', '--porcelain'])) || '';
	const hits = [...list.matchAll(/^worktree (.+)$/gm)].map((m) => m[1]).filter((p) => p.toLowerCase().endsWith(tail) && isDirectory(p));
	if (hits.length === 1) return [{ dir: hits[0] }];
	return isDirectory(path) ? [{ dir: path }] : [];
}

const glob = (pattern: string): RegExp => new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

// 直に消すフォルダ。末尾の * は、親を消すのと同じに見る。途中の名前だけの * は展開する
function deleteTargets(text: string, base: string | null, vars: Vars): Target[] {
	const brace = /^([^{}]*)\{([^{}]*,[^{}]*)\}([^{}]*)$/.exec(text);
	if (brace && !brace[1].endsWith('$')) return brace[2].split(',').flatMap((v) => deleteTargets(brace[1] + v + brace[3], base, vars));
	const path = toPath(text, base, vars);
	if (!path) return [{ unreadable: text }];
	const name = basename(path);
	let dirs = [path];
	if (/^\*(\.\*)?$/.test(name)) dirs = [dirname(path)];
	else if (/[*?]/.test(name)) {
		const re = glob(name);
		try {
			dirs = readdirSync(dirname(path)).filter((n) => re.test(n)).map((n) => join(dirname(path), n));
		} catch {
			dirs = [];
		}
	}
	return dirs.filter(isDirectory).flatMap(worktreesIn);
}

const isFlag = (w: string): boolean => /^-/.test(w) || /^\d*&?>/.test(w);

// パイプで渡す側の、パスになりうる語。先頭はコマンドの名前なので、変数・パスの形のときだけ数える
function givenWords(s: Segment): string[] {
	const first = s.words[0] ?? '';
	return [...(/^\$|[\\/]/.test(first) ? s.words : s.words.slice(1)), ...(/^(where-object|where|\?)$/i.test(first) ? [] : s.subs.flat().flatMap(givenWords))];
}

// 直に消すコマンド 1 つが消すもの。from はパイプで渡す側
function fromDelete(words: string[], from: Segment[], base: string | null, vars: Vars): Target[] {
	const args = words.slice(1).flatMap((w) => /^-(?:literal)?path:(.+)$/i.exec(w)?.[1] ?? w).filter((w) => !isFlag(w) && !/^\/{1,2}[a-z]$/i.test(w)).flatMap((w) => expandAll(w, vars));
	const keep = (text: string) => (t: Target): boolean => !('unreadable' in t) || !!t.must || suspicious(text, vars);
	const out = args.flatMap((text) => deleteTargets(text, base, vars).filter(keep(text)));
	if (from.length === 0) return out;
	const all = from.flatMap((s) => [...s.words, ...s.subs.flat().flatMap((x) => x.words)]);
	const filtered = all.some((w) => FILTER.test(w));
	const recursive = words.some((w) => /^-(r|re|rec\w*)$/i.test(w) || (/^-[dfirvI]+$/i.test(w) && /r/i.test(w)));
	if (filtered && !recursive) return out;
	// 名前で絞っているときは、その名前に当たる worktree だけを数える
	const names = all.flatMap((w, i) => (/^-(i?name|filter|include)$/i.test(w) && all[i + 1] ? [glob(all[i + 1])] : []));
	all.forEach((w, i) => {
		if (/\.(base)?name$/i.test(w) && /^-[ci]?(eq|like)$/i.test(all[i + 1] ?? '') && all[i + 2]) names.push(glob(all[i + 2]));
	});
	const chosen = (dir: string): boolean => names.length === 0 || names.some((re) => re.test(basename(dir)));
	for (const text of from.flatMap(givenWords).filter((w) => !isFlag(w))) {
		const top = toPath(text, base, vars) ?? '';
		out.push(...deleteTargets(text, base, vars).filter(keep(text)).filter((t) => !('dir' in t) || !filtered || (same(t.dir) !== same(top) && chosen(t.dir))));
	}
	return out;
}

// 強制で消す git worktree remove の対象
function fromGit(words: string[], base: string | null, vars: Vars): Target[] {
	let dir = base;
	let i = words.findIndex((w) => commandName(w) === 'git') + 1;
	if (i === 0) return [];
	for (; i < words.length && words[i].startsWith('-'); i++) {
		if (words[i] === '-C') dir = toPath(words[++i] ?? '', dir, vars);
		else if (/^(-c|--git-dir|--work-tree|--namespace)$/.test(words[i])) i++;
	}
	if (words[i] !== 'worktree' || words[i + 1] !== 'remove') return [];
	const rest = words.slice(i + 2);
	if (!rest.some((w) => /^(-f+|--f(o(r(ce?)?)?)?)$/.test(w))) return [];
	const paths = rest.filter((w) => !isFlag(w));
	return paths.length === 0 ? [{ unreadable: '(パスが無い)' }] : paths.flatMap((w) => expandAll(w, vars)).flatMap((w) => gitTarget(w, dir, vars));
}

// コマンドが強制で消す worktree を集める
function collect(segments: Segment[], cwd: string | null, outer: Vars = new Map()): Target[] {
	const vars: Vars = new Map(outer);
	const out: Target[] = [];
	const stack: (string | null)[] = [];
	let base = cwd;
	segments.forEach((segment, at) => {
		const words = stripPrefix(segment.words);
		const name = commandName(words[0]);
		const from: Segment[] = [];
		for (let i = at; segments[i]?.piped; i--) if (segments[i - 1]) from.push(segments[i - 1]);
		remember(segment, vars, from);
		for (const sub of segment.subs) out.push(...collect(sub, base, vars));
		if (PRINT_COMMANDS.has(name)) return;
		if (CD_COMMANDS.has(name)) {
			if (name.startsWith('pu')) stack.push(base);
			const to = words.slice(1).find((w) => !isFlag(w) && !/^\/d$/i.test(w));
			if (to) base = toPath(to, base, vars);
			return;
		}
		if (name === 'popd' || name === 'pop-location') {
			if (stack.length > 0) base = stack.pop()!;
			return;
		}
		if (SHELLS.has(name)) {
			const flag = words.findIndex((w) => /^(-\w*c|\/{1,2}[ck]|-command)$/i.test(w));
			if (flag < 0) return;
			const rest = words.slice(flag + 1);
			const inner = rest.length === 1 ? rest[0] : rest.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' ');
			out.push(...collect(parse(inner, name !== 'bash' && name !== 'sh'), base, vars));
			return;
		}
		if (name === 'find') {
			const exec = words.findIndex((w) => /^-(exec|execdir|ok)$/.test(w));
			const run = words.slice(exec + 1);
			if (exec > 0 && DELETE_COMMANDS.has(commandName(run[0]))) {
				out.push(...fromDelete(run.filter((w) => !['{}', '+', ';'].includes(w)), [{ ...segment, words: words.slice(0, exec) }], base, vars));
			}
			return;
		}
		if (DELETE_COMMANDS.has(name)) {
			out.push(...fromDelete(words, from, base, vars));
			return;
		}
		// git … worktree remove は、前に何が付いていても拾う
		out.push(...fromGit(words, base, vars));
	});
	return out;
}

type Dirty = { dir: string; name: string; lines: string[] | null; mark: string };

// 残っている変更。無ければ null。lines が null なら、確かめられなかった
function inspect(dir: string): Dirty | null {
	const status = git(dir, ['status', '--porcelain', '--untracked-files=all']);
	const lines = status === null ? null : status.split('\n').filter(Boolean);
	if (lines?.length === 0) return null;
	// 了承の後に中身が変わったら別の印になるよう、大きさと更新時刻も入れる
	const hash = createHash('sha256').update(same(dir));
	for (const line of lines ?? []) {
		if (Date.now() > deadline) return { dir, name: basename(dir), lines: null, mark: '' };
		hash.update(`\n${line}`);
		try {
			const s = statSync(join(dir, line.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '')));
			hash.update(` ${s.size} ${s.mtimeMs}`);
		} catch {
			// 消されたファイルには、大きさが無い
		}
	}
	return { dir, name: basename(dir), lines, mark: hash.digest('hex').slice(0, 12) };
}

// 利用者本人の発言の本文。cron・通知・ほかのセッションの発言は、origin.kind が human でない
function humanText(entry: any): string {
	let content: unknown;
	if (entry?.type === 'user' && entry.origin?.kind === 'human' && !entry.isMeta && !entry.isCompactSummary) content = entry.message?.content;
	else if (entry?.type === 'attachment' && entry.attachment?.type === 'queued_command' && entry.attachment.origin?.kind === 'human') content = entry.attachment.prompt;
	const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '';
	return text
		.replace(/<(system-reminder|pasted_content)\b[^>]*>[\s\S]*?<\/\1[^>]*>/g, '\n')
		.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, '\n');
}

// 名前の前に付いてよい説明。「マージできたら」「統合後の」のような条件を了承と読まないよう、決まった言い方だけを受ける
const LEAD = String.raw`(?:(?:[\p{Script=Han}\p{Script=Katakana}ー]{1,8}用の?|使い捨ての?|この|その|残りの|残っている|不要な)\s*)?(?:worktree|ワークツリー|フォルダ)(?:\s*の\s*|\s*:\s*|\s+|(?=[「\x60"']))`;
const LEAD_RE = new RegExp(`^${LEAD}`, 'iu');
const ITEM = String.raw`(?:「[^「」]+」|\x60[^\x60]+\x60|"[^"]+"|'[^']+'|[^\s「」\x60"'、,・と]+)`;
const ITEM_RE = new RegExp(ITEM, 'gu');
const LIST_RE = new RegExp(String.raw`^${ITEM}(?:\s*[と、,・]\s*${ITEM})+$`, 'u');
// 了承と見る 1 行の長さの上限。長い行の照合で、フックの時間切れにならないようにする
const LINE_LIMIT = 500;

const plain = (s: string): string => s.normalize('NFKC').toLowerCase();
const unquote = (s: string): string => s.replace(/^[「`"']/, '').replace(/[」`"']$/, '');

// 行全体が「<フォルダ名> を消して」の形か。名前を並べた形 (「A」と「B」を消して) と、前に説明の付いた形も受ける (12/31、利用者の指示)。
// 並べたほかの名前は、known が worktree の名前と認めたものだけ (「マージできたら」等の条件を、名前と読まないため)。
// 引用 (>) の行は、頭が合わないので外れる
function approves(text: string, name: string, known: (other: string) => boolean): boolean {
	const n = plain(name);
	return text.split(/\r?\n/).some((raw) => {
		if (raw.length > LINE_LIMIT) return false;
		const body = plain(raw).trim().replace(/^[-*]\s+/, '').match(/^(.*\S)\s*を\s*(?:消して|削除して)(?:ください)?[。.!]?$/u)?.[1];
		if (!body) return false;
		return [body, body.replace(LEAD_RE, '')].some((list) => {
			if (unquote(list) === n) return true;
			if (!LIST_RE.test(list)) return false;
			const names = (list.match(ITEM_RE) ?? []).map(unquote);
			return names.includes(n) && names.every((other) => other === n || known(other));
		});
	});
}

// ほかの worktree の名前か。同じ置き場に今あるか、先に消した分なら、会話の記録にパスが出ている
function siblingOf(dir: string, before: string[]): (other: string) => boolean {
	const parent = dirname(dir);
	return (other) => {
		if (/[\\/]/.test(other) || /^\.+$/.test(other)) return false;
		try {
			if (lstatSync(join(parent, other, '.git')).isFile()) return true;
		} catch {
			// 今は無い
		}
		const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const re = new RegExp(`(?:^|[\\\\/\\s"'])${escape(plain(basename(parent)))}[\\\\/]+${escape(other)}(?![\\p{L}\\p{N}_.-])`, 'u');
		// 記録は大きいので、置き場の名前がある行だけを調べる
		return before.some((l) => l.includes(basename(parent)) && re.test(plain(l)));
	};
}

// 今と同じ印で最初に止めた後に、利用者本人が了承しているか
function approved(d: Dirty, lines: string[]): boolean {
	// 変更を見せていないものは、了承できない
	if (!d.lines) return false;
	const from = lines.findIndex((l) => l.includes(d.mark));
	if (from < 0) return false;
	return lines.some((l, i) => {
		if (i <= from || !l.includes('"human"')) return false;
		try {
			// 発言そのものは、名前の根拠に数えない
			return approves(humanText(JSON.parse(l)), d.name, siblingOf(d.dir, lines.slice(0, i)));
		} catch {
			return false;
		}
	});
}

function describeDirty(d: Dirty): string {
	if (!d.lines) return `${d.name}: git status が失敗し、変更の有無を確かめられません`;
	const more = d.lines.length > 10 ? ` ほか ${d.lines.length - 10} 件` : '';
	return `${d.name}: ${d.lines.length} 件 (${d.lines.slice(0, 10).map((l) => l.trim()).join('、')}${more}) [${d.mark}]`;
}

export type Call = HookInput & { tool_name?: string; tool_input?: { command?: string } };

// 止める理由。通すなら null
export function judge(data: Call, limit = SCAN_LIMIT): string | null {
	scanLimit = limit;
	deadline = Date.now() + LIMIT_MS;
	const command = data.tool_input?.command;
	if ((data.tool_name !== 'Bash' && data.tool_name !== 'PowerShell') || typeof command !== 'string') return null;
	const targets = collect(parse(command, data.tool_name === 'PowerShell'), data.cwd ?? null);
	if (targets.length === 0) return null;
	const rule = '共通ルール「作った worktree・ブランチは作業が終わったら片付ける」。課題 i261230-01';
	try {
		const unreadable = targets.flatMap((t) => ('unreadable' in t ? [t.unreadable] : []));
		if (unreadable.length > 0) {
			return `消す worktree のパスを読み取れません (${unreadable.join('、')})。変数・$( )・xargs・ループを使わず、パスをそのまま書いて 1 つずつ流してください (${rule})。`;
		}
		const dirs = new Map(targets.flatMap((t) => ('dir' in t ? [[same(t.dir), t.dir] as const] : [])));
		const dirty = [...dirs.values()].map(inspect).filter((d) => d !== null);
		if (dirty.length === 0) return null;
		let lines: string[] = [];
		try {
			if (data.transcript_path) lines = readFileSync(data.transcript_path, 'utf8').split('\n');
		} catch {
			// 記録が読めなければ、了承は無いものとして止める
		}
		const blocking = dirty.filter((d) => !approved(d, lines));
		if (blocking.length === 0) return null;
		const known = blocking.filter((d) => d.lines);
		const how = known.length > 0 ? `利用者が、このセッションの会話に ${known.map((d) => `「${d.name} を消して」`).join('')} と 1 行で書いたら、同じコマンドが通ります` : '消すときは、利用者が自分で消します';
		return (
			`commit していない変更が残る worktree は、消さずに利用者へ報告してください。${blocking.map(describeDirty).join(' / ')}。` +
			'要らないと自分で判断しないでください。別の消し方で回避もしないでください。' +
			`${how} (${rule})。`
		);
	} catch {
		return `消す worktree に変更が残っていないかを、確かめられませんでした。消さずに利用者へ報告してください (${rule})。`;
	}
}

// 対象と分かる前の不具合で、ほかの作業を止めない
if (basename(process.argv[1] ?? '') === basename(import.meta.filename)) {
	try {
		const reason = judge((await readInput()) as Call);
		if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
	} catch (e) {
		console.error(`guard-worktree-remove: ${e instanceof Error ? e.name : 'error'}`);
	}
}
