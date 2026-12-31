import '../tools/40_test/sandbox.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as tool from '../tools/10_setup/check-dev-tools.ts';

// 課題 i261231-01 (決定 534-A): 新しい PC で開発に要るソフトが揃わない。足りないものを見せるだけの道具を守る
// PC に何が入っているかで結果が変わらないよう、PATH・環境変数・コマンドの実行は差し替える
const base = join(resolve(import.meta.dirname, '..'), 'tmp', `check-dev-tools-test-${process.pid}-${Date.now()}`);
const bin = join(base, 'bin');
const spare = join(base, 'spare');
const list = join(base, 'list.json');
const MARKER = 'dummy-0123456789';
const node = process.execPath;
const windowsOnly = { skip: process.platform !== 'win32' };

const ENTRY = { name: '道具A', projects: ['proj-a'], purpose: '試し', commands: [['aaa', '--version']], known: '1.2.3', install: '手で入れる' };
const FILES = { ...ENTRY, commands: undefined, files: `${spare.replaceAll('\\', '/')}/*/pkg/loader.dll` };
const answer = (stdout: string, code = 0, stderr = '') => async () => ({ code, stdout, stderr });

before(() => {
	for (const d of [bin, spare, join(spare, '1.0.42'), join(spare, '1.0.43/pkg')]) mkdirSync(d, { recursive: true });
	writeFileSync(join(bin, 'aaa.exe'), '');
	writeFileSync(join(spare, 'bbb.exe'), '');
	writeFileSync(join(spare, '1.0.43/pkg/loader.dll'), '');
	writeFileSync(join(bin, 'hello.cmd'), '@echo 4.5.6 %~1\r\n');
});
after(() => rmSync(base, { recursive: true, force: true }));

async function call(entries: unknown, sys: Partial<tool.System> = {}, args: string[] = []): Promise<{ code: number; out: string }> {
	writeFileSync(list, typeof entries === 'string' ? entries : JSON.stringify(entries));
	const lines: string[] = [];
	const code = await tool.run(['--list', list, ...args], (s) => lines.push(s), { path: [bin], registeredPath: [bin], env: {}, registeredEnv: {}, exec: answer('道具 9.8.7 (試し)'), vswhere: join(bin, 'aaa.exe'), ...sys });
	const out = lines.join('\n');
	assert.ok(!out.includes(MARKER), '環境変数の値が表示された');
	return { code, out };
}

describe('check-dev-tools（開発に要るソフトの不足を見せる）', () => {
	test('揃っていれば ✅ と版を出し、終了コードは 0', async () => {
		const r = await call([ENTRY]);
		assert.equal(r.code, 0);
		assert.match(r.out, /✅ 道具A: 9\.8\.7 \(控え 1\.2\.3\)/);
		assert.match(r.out, /揃っている: 1 個 \/ 足りない: 0 個 \/ 要確認: 0 個/);
	});

	test('無ければ ❌ と入れ方・使うプロジェクトを出し、終了コードは 1', async () => {
		const r = await call([{ ...ENTRY, commands: [['aaa'], ['zzz']] }]);
		assert.equal(r.code, 1);
		assert.match(r.out, /❌ 道具A.*zzz/);
		assert.match(r.out, /proj-a/);
		assert.match(r.out, /手で入れる/);
	});

	test('本体はあるのに Path に無いものは、足りないと言わず、足す場所を出す', async () => {
		const r = await call([{ ...ENTRY, commands: [['bbb']], folder: spare }]);
		assert.equal(r.code, 1);
		assert.match(r.out, /⚠️ 道具A.*Path に無い/);
		assert.ok(r.out.includes(spare.replaceAll('\\', '/')));
		assert.match(r.out, /足りない: 0 個 \/ 要確認: 1 個/);
	});

	// pdftotext は Claude Code の PATH にだけあり、夜の試験 (タスクスケジューラ) で見つからなかった
	test('このセッションの PATH にだけあるものを、揃っていると言わない', async () => {
		const r = await call([ENTRY], { registeredPath: [] });
		assert.equal(r.code, 1);
		assert.match(r.out, /⚠️ 道具A.*Windows に登録された Path に無い/);
	});

	test('登録済みで、このセッションにまだ届いていないものは、開き直しを促すだけで 0', async () => {
		const r = await call([ENTRY], { path: [] });
		assert.equal(r.code, 0);
		assert.match(r.out, /💡.*開き直/);
	});

	// rustup は、clippy を入れていなくても cargo-clippy.exe を置く。ファイルの有無だけでは分からない
	test('ファイルがあっても動かないコマンドを、揃っていると言わない。2 つ目以降も動かす', async () => {
		const failed = await call([{ ...ENTRY, commands: [['aaa', 'ok'], ['aaa', 'ng']] }], { exec: async (_f, a) => ({ code: a[0] === 'ng' ? 1 : 0, stdout: '1.1.1', stderr: '' }) });
		assert.equal(failed.code, 1);
		assert.match(failed.out, /⚠️ 道具A.*aaa ng が動かない/);
		const hung = await call([ENTRY], { exec: async () => undefined });
		assert.equal(hung.code, 1);
		assert.match(hung.out, /⚠️ 道具A: 版は不明.*動かない/);
	});

	test('0 以外で終わるのが正しいコマンド (pdftotext -v は 99) は、一覧の exit で許す。版は標準エラーからも読む', async () => {
		const r = await call([{ ...ENTRY, exit: 99 }], { exec: answer('', 99, 'version 4.06') });
		assert.equal(r.code, 0);
		assert.match(r.out, /4\.06/);
	});

	test('expect の語が出力に無ければ、種類違いとして知らせる (gnu 版の Rust)', async () => {
		const entry = { ...ENTRY, expect: 'windows-msvc' };
		assert.equal((await call([entry], { exec: answer('1.0.0 windows-msvc') })).code, 0);
		const r = await call([entry], { exec: answer('1.0.0 windows-gnu') });
		assert.equal(r.code, 1);
		assert.match(r.out, /windows-msvc でない/);
	});

	test('環境変数が無い・指す場所が無い・このセッションにだけあるのを知らせる。値は出さない', async () => {
		const entry = { ...ENTRY, env: ['X_HOME'] };
		assert.match((await call([entry])).out, /⚠️ 道具A.*X_HOME が無い/);
		assert.match((await call([entry], { registeredEnv: { X_HOME: join(base, MARKER) } })).out, /X_HOME の指す場所が無い/);
		assert.match((await call([entry], { env: { X_HOME: spare } })).out, /X_HOME は、このセッションにだけ/);
		assert.equal((await call([entry], { registeredEnv: { x_home: spare } })).code, 0);
	});

	test('コマンドの無いもの (SDK) は、中のファイルで見る。空のフォルダは足りない', async () => {
		const ok = await call([FILES]);
		assert.equal(ok.code, 0);
		assert.match(ok.out, /1\.0\.43/);
		const r = await call([{ ...FILES, files: `${spare.replaceAll('\\', '/')}/*/none/loader.dll` }]);
		assert.equal(r.code, 1);
		assert.match(r.out, /❌ 道具A/);
	});

	test('SDK を別の場所に入れて、環境変数がそのファイルを指していれば、足りないと言わない', async () => {
		const entry = { ...FILES, files: 'D:/dummy/none/*/loader.dll', env: ['X_LOADER'] };
		assert.equal((await call([entry], { registeredEnv: { X_LOADER: join(spare, '1.0.43/pkg/loader.dll') } })).code, 0);
		assert.equal((await call([entry], { registeredEnv: { X_LOADER: spare } })).code, 1);
	});

	test('Visual Studio は vswhere の答えで見る。無い・調べられない、を分ける', async () => {
		const vs = { ...ENTRY, commands: undefined, vsComponent: 'VC.Tools' };
		const calls: string[][] = [];
		const r = await call([vs], { exec: async (file, args) => (calls.push([file, ...args]), { code: 0, stdout: '18.13.1\r\n', stderr: '' }) });
		assert.equal(r.code, 0);
		assert.match(r.out, /18\.13\.1/);
		assert.ok(calls[0].includes('VC.Tools'));
		assert.match((await call([vs], { exec: answer('') })).out, /❌ 道具A/);
		assert.match((await call([vs], { vswhere: 'D:/dummy/vswhere.exe' })).out, /❌ 道具A/);
		// 失敗したときの見出しにも、版の形の数字が入る
		assert.match((await call([vs], { exec: answer('Visual Studio Locator version 3.1.7', 87) })).out, /⚠️ 道具A.*調べられない/);
	});

	test('--project で絞る。使うプロジェクトが未確認のものは外し、外した数を出す', async () => {
		const two = [ENTRY, { ...ENTRY, name: '道具B', projects: ['proj-b'] }, { ...ENTRY, name: '道具C', projects: [] }];
		const r = await call(two, {}, ['--project', 'proj-b']);
		assert.match(r.out, /道具B/);
		assert.ok(!r.out.includes('道具A') && !r.out.includes('道具C'));
		assert.match(r.out, /未確認.*1 個/);
		assert.equal((await call(two, {}, ['--project', 'nashi'])).code, 2);
	});

	test('引数の誤りは 2。一覧の打ち間違い・同じ名前・読めない一覧は 1 で、名指しで止まる', async () => {
		assert.equal((await call([ENTRY], {}, ['--instal'])).code, 2);
		const typo = await call([{ ...ENTRY, comands: ['x'] }]);
		assert.equal(typo.code, 1);
		assert.match(typo.out, /comands/);
		assert.match((await call([{ ...ENTRY, commands: ['aaa'] }])).out, /commands/);
		assert.match((await call([ENTRY, ENTRY])).out, /2 つある/);
		assert.match((await call([{ ...ENTRY, commands: undefined }])).out, /調べ方が無い/);
		assert.equal((await call('{')).code, 1);
	});

	// Windows は、作業フォルダ (一時フォルダ) を PATH より先に探す。そこにある同じ名前の exe を起動しない
	test('一時フォルダに cmd.exe・powershell.exe があっても、本物を使う', windowsOnly, async () => {
		const fake = join(base, 'fake');
		mkdirSync(fake, { recursive: true });
		for (const name of ['cmd.exe', 'powershell.exe']) writeFileSync(join(fake, name), '');
		// Claude Code の中では、この変数があって起きない。ふつうのターミナルと同じにする
		const before = { TEMP: process.env.TEMP, TMP: process.env.TMP, NoDefaultCurrentDirectoryInExePath: process.env.NoDefaultCurrentDirectoryInExePath };
		try {
			process.env.TEMP = process.env.TMP = fake;
			delete process.env.NoDefaultCurrentDirectoryInExePath;
			assert.match((await tool.exec(join(bin, 'hello.cmd'), ['x']))?.stdout ?? '', /4\.5\.6 x/);
			assert.ok((await tool.realSystem()).registeredPath.length > 0);
		} finally {
			for (const [name, value] of Object.entries(before)) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	});

	// システムの環境変数には USERNAME=SYSTEM が登録されていて、ログオンした人の値と違う
	test('%USERNAME% はセッションの値で開き、変数の中の ; は、開いた後に分ける', () => {
		const r = tool.registered({ Path: 'D:\\dummy\\%USERNAME%;%X_DIRS%', USERNAME: 'SYSTEM', X_DIRS: 'D:\\a;D:\\b' }, {}, { USERNAME: 'user1' });
		assert.deepEqual(r.path, ['D:\\dummy\\user1', 'D:\\a', 'D:\\b']);
	});

	// 起動した後に登録された変数を、Path が参照していることがある
	test('登録された Path の %変数% は、登録された変数で開く', () => {
		const r = tool.registered({ Path: '%X_HOME%\\bin;%SystemDrive%\\y', X_HOME: '%X_ROOT%\\x' }, { PATH: 'D:\\dummy\\日本語', X_ROOT: 'D:\\dummy' }, { SystemDrive: 'C:' });
		assert.deepEqual(r.path, ['D:\\dummy\\x\\bin', 'C:\\y', 'D:\\dummy\\日本語']);
		assert.equal(r.env.X_HOME, 'D:\\dummy\\x');
	});

	test('本物の実行: 終了コードと 2 つの出力を分けて返し、起動できない・時間切れは undefined。cmd も動く', windowsOnly, async () => {
		const [ng, none, slow, broken, cmd] = await Promise.all([
			tool.exec(node, ['-e', 'console.log("o"); console.error("e"); process.exitCode = 3']),
			tool.exec(join(base, 'none.exe'), []),
			tool.exec(node, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 500 }),
			tool.exec(join(bin, 'aaa.exe'), []),
			tool.exec(join(bin, 'hello.cmd'), ['x']),
		]);
		assert.deepEqual([ng?.code, ng?.stdout.trim(), ng?.stderr.trim()], [3, 'o', 'e']);
		assert.deepEqual([none, slow, broken], [undefined, undefined, undefined]);
		assert.match(cmd?.stdout ?? '', /4\.5\.6 x/);
	});

	test('本物の Windows の登録値を読める', windowsOnly, async () => {
		const sys = await tool.realSystem();
		assert.ok(sys.registeredPath.some((p) => /\\windows\\system32$/i.test(p)));
		assert.ok(!sys.registeredPath.some((p) => /%systemroot%/i.test(p)));
	});

	test('本物の一覧が、決まった形で読める', async () => {
		const lines: string[] = [];
		await tool.run([], (s) => lines.push(s), { path: [], registeredPath: [], env: {}, registeredEnv: {}, exec: answer(''), vswhere: '' });
		const real = JSON.parse(readFileSync(resolve(import.meta.dirname, '../tools/10_setup/dev-tools.json'), 'utf8')) as unknown[];
		const total = [...lines.at(-1)!.matchAll(/(\d+) 個/g)].reduce((sum, m) => sum + Number(m[1]), 0);
		assert.equal(total, real.length);
	});
});
