// 開発に要るソフトが、この PC に揃っているかを見せる (課題 i261231-01、決定 534-A)。一覧は、隣の dev-tools.json。
// 使い方: node tools/10_setup/check-dev-tools.ts [--project <プロジェクト名>] [--list <ファイル>]
// 見せるだけで、何も入れず、設定も変えない。入れるのは、利用者が確かめてから。
// Path と環境変数は、Windows に登録された値と、このセッションの値の両方を見る。片方にだけあると、動く所と動かない所が出る。
// 環境変数の値は表示しない。
// 終了コード: 0 = 揃っている、1 = 足りない・要確認がある・一覧を読めない、2 = 引数の誤り
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { argv } from 'node:process';
import { parseArgs } from 'node:util';

// commands は、1 つ 1 つを動かして確かめる。版は 1 つ目から読む。exit は正しい終了コード (既定は 0)、expect は 1 つ目の出力にあるはずの語
// files は、* をフォルダ 1 つ分に使える
type Entry = { name: string; projects: string[]; purpose: string; commands?: string[][]; exit?: number; expect?: string; vsComponent?: string; files?: string; known: string; folder?: string; env?: string[]; install: string };
type Env = Record<string, string | undefined>;
type Output = { code: number; stdout: string; stderr: string };
// 起動できない・時間切れなら undefined
type Exec = (file: string, args: string[]) => Promise<Output | undefined>;
export type System = { path: string[]; registeredPath: string[]; env: Env; registeredEnv: Env; exec: Exec; vswhere: string };

const isText = (v: unknown) => typeof v === 'string' && v !== '';
const isTexts = (v: unknown) => Array.isArray(v) && v.every(isText);
const isCommands = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((c) => isTexts(c) && c.length > 0);
const KEYS: Record<string, (v: unknown) => boolean> = { name: isText, projects: isTexts, purpose: isText, commands: isCommands, exit: Number.isInteger, expect: isText, vsComponent: isText, files: isText, known: isText, folder: isText, env: isTexts, install: isText };

class Stop extends Error {}

function display(path: string): string {
	const rel = relative(homedir(), path);
	return (rel.startsWith('..') || isAbsolute(rel) ? path : `~/${rel}`).replaceAll('\\', '/');
}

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
		for (const [key, value] of Object.entries(e ?? {})) {
			if (!KEYS[key]?.(value)) throw new Stop(`一覧の項目が正しくない: ${e.name} の ${key}`);
		}
		for (const key of ['name', 'projects', 'purpose', 'known', 'install'] as const) {
			if (e?.[key] === undefined) throw new Stop(`一覧に ${key} が無い: ${e?.name}`);
		}
		if (!e.commands && !e.vsComponent && !e.files) throw new Stop(`一覧に調べ方が無い (commands・vsComponent・files のどれか): ${e.name}`);
		if (seen.has(e.name)) throw new Stop(`一覧に同じ名前が 2 つある: ${e.name}`);
		seen.add(e.name);
	}
	return list as Entry[];
}

function findCommand(name: string, folders: string[]): string | undefined {
	for (const folder of folders) {
		for (const ext of ['.exe', '.cmd', '.bat']) {
			const file = join(folder, name + ext);
			// ストア版の pwsh は特別なリンクで、existsSync では見つからない
			if (lstatSync(file, { throwIfNoEntry: false })) return file;
		}
	}
	return undefined;
}

// * のフォルダが複数あれば、名前の順で最後のものを返す
function findFile(pattern: string): string | undefined {
	const at = pattern.indexOf('/*/');
	if (at < 0) return existsSync(pattern) ? pattern : undefined;
	const parent = pattern.slice(0, at);
	if (!existsSync(parent)) return undefined;
	const names = readdirSync(parent).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
	return names.map((name) => findFile(`${parent}/${name}/${pattern.slice(at + 3)}`)).find((file) => file !== undefined);
}

function envOf(env: Env, name: string): string | undefined {
	const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
	return key === undefined ? undefined : env[key] || undefined;
}

type Result = { missing: string[]; warns: string[]; hints: string[]; version?: string };

const versionIn = (text: string | undefined) => text?.match(/\d+(?:\.\d+)+/)?.[0];

async function checkCommands(e: Entry, sys: System, r: Result): Promise<void> {
	const outputs = await Promise.all(e.commands!.map(async ([name, ...args]) => {
		const here = findCommand(name, sys.path);
		const registered = findCommand(name, sys.registeredPath);
		const spare = e.folder ? findCommand(name, [e.folder]) : undefined;
		const file = here ?? registered ?? spare;
		if (!file) {
			r.missing.push(name);
			return undefined;
		}
		if (!registered && here) r.warns.push(`${name} は、このセッションの PATH にだけあり、Windows に登録された Path に無い (${display(resolve(here, '..'))} を足す)`);
		else if (!registered) r.warns.push(`${name} の本体はあるが、Path に無い (${display(e.folder!)} を足す)`);
		else if (!here) r.hints.push(`${name} は登録済み。このセッションには、アプリを開き直すと届く`);
		// ファイルがあるだけでは足りない。rustup は、部品を入れていなくても cargo-clippy.exe を置く
		const out = await sys.exec(file, args);
		if (out?.code === (e.exit ?? 0)) return out.stdout + out.stderr;
		r.warns.push(`${[name, ...args].join(' ')} が動かない (${out ? `終了コード ${out.code}` : '起動できないか、時間切れ'})`);
		return undefined;
	}));
	r.version = versionIn(outputs[0]);
	if (e.expect && outputs[0] !== undefined && !outputs[0].includes(e.expect)) r.warns.push(`${e.expect} でない`);
}

async function checkVisualStudio(component: string, sys: System, r: Result): Promise<void> {
	const out = existsSync(sys.vswhere) ? await sys.exec(sys.vswhere, ['-latest', '-prerelease', '-products', '*', '-requires', component, '-property', 'installationVersion']) : { code: 0, stdout: '' };
	if (out?.code !== 0) r.warns.push('vswhere が動かず、調べられない');
	else if (!(r.version = versionIn(out.stdout))) r.missing.push(component);
}

function checkFiles(e: Entry, sys: System, r: Result): void {
	const file = findFile(e.files!);
	// 決まった場所に無くても、環境変数がそのファイルを指していれば使える
	const pointed = (e.env ?? []).map((name) => envOf(sys.registeredEnv, name) ?? envOf(sys.env, name)).some((value) => value !== undefined && basename(value).toLowerCase() === basename(e.files!).toLowerCase() && statSync(value, { throwIfNoEntry: false })?.isFile());
	if (file) r.version = versionIn(file);
	else if (!pointed) r.missing.push(e.files!);
}

async function check(e: Entry, sys: System): Promise<Result> {
	const r: Result = { missing: [], warns: [], hints: [] };
	if (e.commands) await checkCommands(e, sys, r);
	if (e.vsComponent) await checkVisualStudio(e.vsComponent, sys, r);
	if (e.files) checkFiles(e, sys, r);
	// 本体が無いときの環境変数は、入れ方の行に書いてあるので重ねて言わない
	if (r.missing.length > 0) return r;

	for (const name of e.env ?? []) {
		const registered = envOf(sys.registeredEnv, name);
		const value = registered ?? envOf(sys.env, name);
		if (!value) r.warns.push(`環境変数 ${name} が無い`);
		else if (!existsSync(value)) r.warns.push(`環境変数 ${name} の指す場所が無い`);
		else if (!registered) r.warns.push(`環境変数 ${name} は、このセッションにだけあり、Windows に登録されていない`);
	}
	return r;
}

export async function run(args: string[], log: (s: string) => void, given?: System): Promise<number> {
	let values: { project?: string; list?: string };
	try {
		values = parseArgs({ args, options: { project: { type: 'string' }, list: { type: 'string' } } }).values;
	} catch {
		log('引数の誤り: 使えるのは --project <プロジェクト名>・--list <ファイル>');
		return 2;
	}
	try {
		const all = readList(resolve(values.list ?? join(import.meta.dirname, 'dev-tools.json')));
		const entries = values.project === undefined ? all : all.filter((e) => e.projects.includes(values.project!));
		if (entries.length === 0) {
			log(`引数の誤り: 一覧に無いプロジェクト。あるのは ${[...new Set(all.flatMap((e) => e.projects))].join('・')}`);
			return 2;
		}
		const sys = given ?? (await realSystem());
		// コマンドの起動を待つ時間が長いので、並べて調べる
		const results = await Promise.all(entries.map((e) => check(e, sys)));
		const count = { ok: 0, missing: 0, warn: 0 };
		entries.forEach((e, i) => {
			const r = results[i];
			const users = e.projects.join('・') || '未確認';
			if (r.missing.length > 0) {
				count.missing++;
				log(`❌ ${e.name}: 見つからない (${r.missing.join('・')})`);
				log(`   使うプロジェクト: ${users} / 用途: ${e.purpose} / 控えの版: ${e.known}`);
				log(`   入れ方: ${e.install}`);
			} else {
				const version = `${r.version ?? '版は不明'} (控え ${e.known})`;
				if (r.warns.length > 0) count.warn++;
				else count.ok++;
				log(r.warns.length > 0 ? `⚠️ ${e.name}: ${version}。${r.warns.join('。')} [使うプロジェクト: ${users}]` : `✅ ${e.name}: ${version}`);
			}
			for (const h of r.hints) log(`   💡 ${h}`);
		});
		const unknown = all.filter((e) => e.projects.length === 0).length;
		if (values.project !== undefined && unknown > 0) log(`💡 使うプロジェクトが未確認のソフトは外した: ${unknown} 個`);
		log(`揃っている: ${count.ok} 個 / 足りない: ${count.missing} 個 / 要確認: ${count.warn} 個`);
		return count.missing + count.warn > 0 ? 1 : 0;
	} catch (e) {
		if (!(e instanceof Stop)) throw e;
		log(`❌ ${e.message}`);
		return 1;
	}
}

// 名前だけで起動すると、作業フォルダ (一時フォルダ) にある同じ名前の exe が先に動く
const system32 = (path: string) => join(envOf(process.env, 'SystemRoot') ?? 'C:/Windows', 'System32', path);

export function exec(file: string, args: string[], opts: { timeout?: number; env?: Env } = {}): Promise<Output | undefined> {
	return new Promise((done) => {
		// 作業フォルダの rust-toolchain などに引かれて、版を聞いただけで何かが入るのを防ぐ
		const options = { timeout: opts.timeout ?? 15000, windowsHide: true, cwd: tmpdir(), env: { ...(opts.env ?? process.env), RUSTUP_AUTO_INSTALL: '0' } };
		const finish = (error: { code?: unknown } | null, stdout: string, stderr: string) => {
			const code = error ? error.code : 0;
			done(typeof code === 'number' ? { code, stdout, stderr } : undefined);
		};
		try {
			// cmd・bat は、直接は起動できない
			const viaCmd = ['.cmd', '.bat'].includes(extname(file).toLowerCase());
			const child = viaCmd ? execFile(system32('cmd.exe'), ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${a}"`).join(' ')}"`], { ...options, windowsVerbatimArguments: true }, finish) : execFile(file, args, options, finish);
			child.stdin?.end();
		} catch {
			done(undefined);
		}
	});
}

// 登録された値 (%変数% を開く前) を、Windows と同じ順で重ねる。Path だけは、システムとユーザの分をつなぐ
// USERNAME は、システムの側に SYSTEM と登録されていて、ログオンした人の値と違うので、セッションの値を使う
export function registered(machine: Env, user: Env, session: Env): { path: string[]; env: Env } {
	const isPath = (name: string) => name.toLowerCase() === 'path';
	const raw: Env = {};
	for (const [name, value] of [...Object.entries(machine), ...Object.entries(user)]) if (!isPath(name)) raw[name.toLowerCase()] = value;
	const expand = (value: string, depth = 0): string => value.replace(/%([^%]+)%/g, (whole, name) => {
		const found = isPath(name) || depth > 5 ? undefined : (name.toUpperCase() === 'USERNAME' ? envOf(session, name) : undefined) ?? raw[name.toLowerCase()] ?? envOf(session, name);
		return found === undefined ? whole : expand(found, depth + 1);
	});
	const names = [...new Map([...Object.keys(machine), ...Object.keys(user)].filter((n) => !isPath(n)).map((n) => [n.toLowerCase(), n])).values()];
	return {
		path: [machine, user].flatMap((env) => split(expand(envOf(env, 'Path') ?? ''))),
		env: Object.fromEntries(names.map((n) => [n, expand(raw[n.toLowerCase()] ?? '')])),
	};
}

function split(value: string | undefined): string[] {
	return (value ?? '').split(';').map((p) => p.trim().replaceAll('"', '')).filter((p) => p !== '');
}

// reg query の出力はコードページで変わり、日本語の場所が化ける。UTF-8 と決めて PowerShell で読む
const READ_REGISTRY = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
function Read-Values($key) { $h = @{}; foreach ($n in $key.GetValueNames()) { if ($n) { $h[$n] = [string]$key.GetValue($n, '', 'DoNotExpandEnvironmentNames') } }; $h }
$m = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')
$u = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
@{ machine = (Read-Values $m); user = (Read-Values $u) } | ConvertTo-Json -Compress`;

export async function realSystem(): Promise<System> {
	if (process.platform !== 'win32') throw new Stop('Windows でだけ動く');
	const out = await exec(system32('WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', READ_REGISTRY]);
	let values: { machine: Env; user: Env };
	try {
		if (out?.code !== 0) throw new Error();
		values = JSON.parse(out.stdout.replace(/^\uFEFF/, ''));
	} catch {
		throw new Stop('Windows に登録された環境変数を読めない');
	}
	const reg = registered(values.machine, values.user, process.env);
	// 登録したばかりの RUSTUP_HOME などが届いていないと、別の置き場を見て誤る
	const env: Env = { ...process.env };
	for (const [name, value] of Object.entries(reg.env)) if (envOf(env, name) === undefined) env[name] = value;
	return {
		path: split(envOf(process.env, 'Path')),
		registeredPath: reg.path,
		env: process.env,
		registeredEnv: reg.env,
		exec: (file, args) => exec(file, args, { env }),
		vswhere: join(envOf(process.env, 'ProgramFiles(x86)') ?? 'C:/Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe'),
	};
}

const isMain = (import.meta as { main?: boolean }).main ?? basename(argv[1] ?? '') === 'check-dev-tools.ts';
if (isMain) process.exitCode = await run(argv.slice(2), (s) => console.log(s));
