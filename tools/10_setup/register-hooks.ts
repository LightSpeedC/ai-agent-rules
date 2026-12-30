// ~/.claude/settings.json の hooks に、足りないフックの登録だけを足す (課題 i261107-02、決定 512-A)。登録すべき一覧は、隣の claude-hooks.json。
// 使い方: node tools/10_setup/register-hooks.ts [--apply] [--settings <ファイル>] [--list <ファイル>]
// --settings が無ければ、環境変数 CLAUDE_CONFIG_DIR (Claude Code の設定の置き場) の settings.json、それも無ければ ~/.claude のものを使う。
// 引数なしでは、足す内容を見せるだけで書かない。書くのは --apply のときだけ。書くと、動いているセッションにもすぐ効く。
// 既にある登録は、一覧と違っていても変えず、知らせるだけにする。よそのフックには触らず、名前も出さない。
// 設定には API キーの平文が入りうる。設定の中の値と、例外の文 (中身の断片が入る) は、どこにも表示しない。
// 終了コード: 0 = 揃っている・足した (見るだけのときは、足りないだけなら 0)、1 = 要確認がある・書けない、2 = 引数の誤り
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { argv } from 'node:process';
import { parseArgs } from 'node:util';

type Entry = { event: string; matcher?: string; script: string; args?: string; argsVary?: boolean; timeout: number; statusMessage?: string; pending?: string };
type Hook = { type?: unknown; command?: unknown; timeout?: unknown; statusMessage?: unknown };
type Group = { matcher?: unknown; hooks: Hook[] };
type Settings = Record<string, unknown> & { hooks?: Record<string, Group[]> };
type Found = { event: string; matcher: unknown; root: string; script: string; args: string; plain: boolean; hook: Hook };
// 試験で、書く直前の割り込み・名前の変更の失敗・控えの名前の衝突を作るための口
// onResult は、設定を比べ終えたときに、足りない名前と要確認の件数を渡す (書く前。途中で止まれば呼ばない)
export type RunOptions = { beforeRename?: () => void; rename?: (from: string, to: string) => void; stamp?: string; onResult?: (r: { missing: string[]; problems: number }) => void };

const DIR = 'tools/80_ops/claude-hooks';
const REPO = realpathSync.native(resolve(import.meta.dirname, '../..')).replaceAll('\\', '/');
const KEYS: Record<string, string> = { event: 'string', matcher: 'string', script: 'string', args: 'string', argsVary: 'boolean', timeout: 'number', statusMessage: 'string', pending: 'string' };
const EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'SessionEnd', 'Stop', 'SubagentStart', 'SubagentStop', 'PreCompact', 'Notification', 'PermissionRequest'];

// 知らせてよい文だけを持つ失敗。ほかの例外は、文を出さずに code だけを出す
class Stop extends Error {}

function display(path: string): string {
	const rel = relative(homedir(), path);
	return (rel.startsWith('..') || isAbsolute(rel) ? path : `~/${rel}`).replaceAll('\\', '/');
}

function codeOf(e: unknown): string {
	return String((e as NodeJS.ErrnoException)?.code ?? '理由は不明');
}

// 一覧の打ち間違い (timout 等) を黙って通すと、違う登録を書いてしまう
function readList(path: string): Entry[] {
	let list: unknown;
	try {
		list = JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		throw new Stop(`一覧を JSON として読めない: ${display(path)}`);
	}
	if (!Array.isArray(list) || list.length === 0) throw new Stop('一覧が配列でないか、空');
	const seen = new Set<string>();
	for (const e of list as Entry[]) {
		const name = `${e?.event} ${e?.script}`;
		for (const [key, value] of Object.entries(e ?? {})) {
			if (typeof value !== KEYS[key]) throw new Stop(`一覧の項目が正しくない: ${name} の ${key}`);
		}
		if (!e?.event || !e.script || !e.timeout) throw new Stop(`一覧に event・script・timeout のどれかが無い: ${name}`);
		if (!EVENTS.includes(e.event)) throw new Stop(`一覧の event が知らない名前: ${name}`);
		if (seen.has(name)) throw new Stop(`一覧に同じ登録が 2 つある: ${name}`);
		if (!existsSync(join(REPO, DIR, e.script))) throw new Stop(`一覧のスクリプトが無い: ${name}`);
		seen.add(name);
	}
	return list as Entry[];
}

function parseSettings(text: string): Settings {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Stop('設定を JSON として読めない');
	}
	const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
	if (!isObject(value)) throw new Stop('設定の形が違う (一番外がオブジェクトでない)');
	const settings = value as Settings;
	if (settings.hooks !== undefined) {
		if (!isObject(settings.hooks)) throw new Stop('設定の hooks の形が違う');
		for (const groups of Object.values(settings.hooks)) {
			if (!Array.isArray(groups) || !groups.every((g) => isObject(g) && Array.isArray(g.hooks) && g.hooks.every(isObject))) throw new Stop('設定の hooks の中の形が違う');
		}
	}
	return settings;
}

// このフォルダのスクリプトを呼ぶ登録を、文字列の形で拾う。実体のパスで比べると、消えたドライブを指す登録を「無い」と数えて、二重に足す
// 読み取れない書き方で一覧のスクリプトを呼ぶものがあれば、同じ理由で止める
function findOurs(settings: Settings, entries: Entry[]): Found[] {
	const found: Found[] = [];
	for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
		for (const group of groups) {
			for (const hook of group.hooks) {
				const command = typeof hook.command === 'string' ? hook.command.replaceAll('\\', '/') : '';
				const m = command.match(/"([^"]+)\/tools\/80_ops\/claude-hooks\/([\w-]+\.ts)"\s*(.*)$/) ?? command.match(/(?:^|\s)([^\s"]+)\/tools\/80_ops\/claude-hooks\/([\w-]+\.ts)(?=\s|$)\s*(.*)$/);
				// 拾えた 1 つを除いた残り。1 つの command で 2 つ呼ぶ形も、下の網にかける
				const rest = m ? m[3] : JSON.stringify(hook);
				const other = entries.find((x) => rest.toLowerCase().includes(x.script.toLowerCase()));
				if (other) throw new Stop(`${event} に、読み取れない書き方で ${other.script} を呼ぶ登録がある。二重に足さないよう、何も足さない。手で確かめる`);
				if (m) found.push({ event, matcher: group.matcher, root: m[1], script: m[2], args: m[3].trim(), plain: command.startsWith('node "'), hook });
			}
		}
	}
	return found;
}

// 新しく書く登録の置き場。既にある登録と同じ書き方にする
function rootOf(found: Found[], warn: (text: string) => void): string {
	for (const f of found) {
		let real: string | undefined;
		try {
			real = realpathSync.native(f.root).replaceAll('\\', '/');
		} catch {
			// 下で止める
		}
		if (real !== REPO) throw new Stop(`既にある ${f.script} の登録の置き場が、このリポジトリでないか、いま見えない (消えたドライブ・別の clone)。二重に足さないよう、何も足さない`);
	}
	const roots = [...new Set(found.map((f) => f.root))];
	if (roots.length > 1) warn(`置き場の書き方が混ざっている (${roots.map(display).join('・')})。新しい登録は ${display(roots[0])} で書く`);
	return roots[0] ?? REPO;
}

// 元の文字コード・改行・字下げのまま書き戻せる関数。書き戻すと形が変わる設定なら undefined
function writerFor(raw: string, settings: Settings): ((s: Settings) => string) | undefined {
	const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
	const eol = raw.includes('\r\n') ? '\r\n' : '\n';
	const indent = raw.match(/\n([ \t]+)/)?.[1] ?? '\t';
	const tail = raw.match(/\s*$/)![0];
	const write = (s: Settings) => bom + JSON.stringify(s, null, indent).replaceAll('\n', eol) + tail;
	return write(settings) === raw ? write : undefined;
}

function stamp(): string {
	return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function save(path: string, before: Buffer, text: string, opts: RunOptions, log: (s: string) => void): void {
	const mode = statSync(path).mode & 0o777;
	// 控えにも一時ファイルにも API キーが入る。置き場は元と同じフォルダだけにし、権限も元に揃える
	const backup = `${path}.bak-${opts.stamp ?? stamp()}`;
	const temp = `${path}.tmp-${process.pid}`;
	// 失敗したら消すもの。自分が作ったものだけを入れる
	const made: string[] = [];
	const create = (file: string, data: Buffer | string) => {
		try {
			writeFileSync(file, data, { mode, flag: 'wx' });
		} catch (e) {
			// 途中まで書けたものは消す。前からあったもの (EEXIST) は他人のファイルなので消さない
			if (codeOf(e) !== 'EEXIST') made.push(file);
			throw e;
		}
		made.push(file);
	};
	try {
		create(backup, before);
		create(temp, text);
		opts.beforeRename?.();
		// Claude Code 自身も設定を書く。比べてから名前を変えるまでの短い隙間は残る
		if (!readFileSync(path).equals(before)) throw new Stop('読んだ後に設定が変わった。書かずに止めた。もう一度流す');
		(opts.rename ?? renameSync)(temp, path);
	} catch (e) {
		for (const file of made) {
			try {
				rmSync(file, { force: true });
			} catch {
				log(`⚠️ 消せなかった (API キーが入っている。手で消す): ${display(file)}`);
			}
		}
		if (e instanceof Stop) throw e;
		throw new Stop(`設定を書けない (${codeOf(e)})。元の設定は変えていない`);
	}
	log(`控え: ${display(backup)} (設定の API キーも入っている。要らなくなったら消す)`);
	if (readFileSync(path, 'utf8') !== text) throw new Stop('書いた後に読み直すと、中身が違う。控えと比べる');
}

function main(args: string[], log: (s: string) => void, opts: RunOptions): number {
	let values: { apply?: boolean; settings?: string; list?: string };
	try {
		values = parseArgs({ args, options: { apply: { type: 'boolean' }, settings: { type: 'string' }, list: { type: 'string' } } }).values;
	} catch {
		log('引数の誤り: 使えるのは --apply・--settings <ファイル>・--list <ファイル>');
		return 2;
	}
	if (values.settings === '' || values.list === '') {
		log('引数の誤り: --settings・--list の値が空');
		return 2;
	}
	// worktree を消すと、登録したパスが切れる。本体から流させる
	if (values.settings === undefined && lstatSync(join(REPO, '.git'), { throwIfNoEntry: false })?.isFile()) throw new Stop('worktree の中から流している。本体のフォルダから流す');

	const entries = readList(resolve(values.list ?? join(import.meta.dirname, 'claude-hooks.json')));
	const given = resolve(values.settings ?? join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'));
	if (!existsSync(given)) throw new Stop(`設定のファイルが無い: ${display(given)}`);
	const path = realpathSync.native(given);
	const before = readFileSync(path);
	const raw = before.toString('utf8');
	// 読めないバイトは別の字に変わり、書き戻すと元に戻らない
	if (!Buffer.from(raw, 'utf8').equals(before)) throw new Stop('設定を UTF-8 として読めない');
	const settings = parseSettings(raw.replace(/^\uFEFF/, ''));

	let problems = 0;
	const warn = (text: string) => {
		problems++;
		log(`⚠️ ${text}`);
	};
	if (settings.disableAllHooks === true) log('💡 disableAllHooks が true なので、登録があってもフックは動かない');

	const found = findOurs(settings, entries);
	const root = rootOf(found, warn);
	// event とスクリプトの組で見る。正しい event にもあるときも、余分なほうを知らせる
	const strays = found.filter((f) => !entries.some((e) => e.script === f.script && e.event === f.event));
	for (const name of new Set(strays.map((f) => `${f.script}: ${entries.some((e) => e.script === f.script) ? `一覧と違う event (${f.event}) に登録されている` : '登録されているが、一覧に無い'}`))) warn(`${name}。変えていない`);
	const missing: Entry[] = [];
	let kept = 0;
	for (const e of entries) {
		const own = found.filter((f) => f.script === e.script && f.event === e.event);
		if (e.pending) {
			log(own.length > 0 ? `💡 ${e.script}: 登録済みなのに、一覧では未定 (${e.pending})。一覧を直す` : `💡 ${e.script}: 登録するかが未定なので足さない (${e.pending})`);
			continue;
		}
		if (own.length === 0) {
			if (!strays.some((f) => f.script === e.script)) missing.push(e);
			continue;
		}
		if (own.length > 1) warn(`${e.script}: ${e.event} に二重に登録されている。変えていない`);
		const [f] = own;
		// 設定の側の値は出さない (手で書いた引数に秘密が入りうる)
		const differs: string[] = [];
		if (!f.plain) differs.push('呼び方');
		// "" と "*" は、matcher なしと同じで、全部に当たる
		if ((f.matcher || '*') !== (e.matcher ?? '*')) differs.push('matcher');
		if (f.args !== (e.args ?? '') && !e.argsVary) differs.push('引数');
		if (f.hook.timeout !== e.timeout) differs.push('timeout');
		if (f.hook.statusMessage !== e.statusMessage) differs.push('statusMessage');
		if (differs.length > 0) warn(`${e.script}: 一覧と違う項目がある (${differs.join('・')})。変えていない`);
		else kept++;
		const extra = Object.keys(f.hook).filter((k) => !['type', 'command', 'timeout', 'statusMessage'].includes(k));
		if (extra.length > 0) log(`💡 ${e.script}: 一覧で決めていない欄がある (${extra.join('・')})`);
		if (e.argsVary && f.args !== (e.args ?? '')) log(`💡 ${e.script}: 引数が一覧と違う (PC ごとに変えてよい)。一覧では「${e.args ?? ''}」`);
	}

	opts.onResult?.({ missing: missing.map((e) => e.script), problems });

	const write = writerFor(raw, settings);
	if (missing.length > 0 && display(root) !== root) log('💡 下の ~ は表示だけ。設定には実際のパスで書く (手で足すときも、実際のパスに直す)');
	if (missing.length > 0) {
		const next = structuredClone(settings);
		next.hooks ??= {};
		log(`${values.apply ? '足す登録' : '足りない登録'}:`);
		for (const e of missing) {
			const group = {
				...(e.matcher === undefined ? {} : { matcher: e.matcher }),
				hooks: [{ type: 'command', command: `node "${root}/${DIR}/${e.script}"${e.args ? ` ${e.args}` : ''}`, timeout: e.timeout, ...(e.statusMessage === undefined ? {} : { statusMessage: e.statusMessage }) }],
			};
			(next.hooks[e.event] ??= []).push(group);
			log(`${e.event} の末尾に:\n${JSON.stringify(group, null, 2).replaceAll(root, display(root))}`);
		}
		if (!write) {
			problems++;
			log('⚠️ この設定は、書き戻すと元の形 (字下げ・1 行の配列など) が変わるため、道具では書けない。上の内容を手で足す');
		} else if (values.apply) {
			save(path, before, write(next), opts, log);
		}
	}
	const applied = values.apply && write !== undefined && missing.length > 0;
	log(`${applied ? '足した' : '足りない'}: ${missing.length} 個 / 一致: ${kept} 個 / 要確認: ${problems} 個 (${display(path)})`);
	if (missing.length > 0 && !values.apply && write) log('書くときは --apply を付ける');
	return problems > 0 ? 1 : 0;
}

export function run(args: string[], log: (s: string) => void, opts: RunOptions = {}): number {
	try {
		return main(args, log, opts);
	} catch (e) {
		log(e instanceof Stop ? `❌ ${e.message}` : `❌ 途中で止まった (${codeOf(e)})`);
		return 1;
	}
}

const isMain = (import.meta as { main?: boolean }).main ?? basename(argv[1] ?? '') === 'register-hooks.ts';
if (isMain) process.exitCode = run(argv.slice(2), (s) => console.log(s));
