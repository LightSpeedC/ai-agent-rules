import '../tools/40_test/sandbox.ts';
import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { run, type RunOptions } from '../tools/10_setup/register-hooks.ts';

// 課題 i261107-02 (決定 512-A): フックの登録を PC ごとに手で書いていたため、Leo に 1 つ足りなかった。足りない登録だけを足す道具で揃える
// 設定には API キーの平文が入りうる。どの失敗の道でも、設定の中の値を表示しないことを守る
// 本物の ~/.claude/settings.json には触らない。必ず --settings で tmp/ の下を渡す
const root = realpathSync.native(resolve(import.meta.dirname, '..')).replaceAll('\\', '/');
const base = join(root, 'tmp', `register-hooks-test-${process.pid}-${Date.now()}`);
const DIR = 'tools/80_ops/claude-hooks';
const MARKER = 'dummy-0123456789';
let n = 0;
let dir = '';
let settings = '';
let list = '';
const aliases: string[] = [];

type Json = Record<string, any>;
const LIST = [
	{ event: 'PreToolUse', matcher: 'Bash|PowerShell', script: 'guard-bash-cd.ts', timeout: 15, statusMessage: '確かめ中' },
	{ event: 'UserPromptSubmit', script: 'remind-title-color.ts', timeout: 15 },
	{ event: 'UserPromptSubmit', script: 'remind-choice-number.ts', timeout: 15, statusMessage: '添え中' },
	{ event: 'SessionStart', script: 'session-start.ts', args: 'copy obsidian', argsVary: true, timeout: 45 },
];

function cmd(script: string, args = '', at = root): string {
	return `node "${at}/${DIR}/${script}"${args ? ` ${args}` : ''}`;
}

function hook(script: string, more: Json = {}): Json {
	return { type: 'command', command: cmd(script), timeout: 15, ...more };
}

// remind-choice-number.ts だけが足りない設定
function full(): Json {
	return {
		env: { DUMMY_VALUE: MARKER },
		hooks: {
			PreToolUse: [
				{ matcher: 'Bash', hooks: [{ type: 'command', command: `other-tool --token ${MARKER}` }] },
				{ matcher: 'Bash|PowerShell', hooks: [hook('guard-bash-cd.ts', { statusMessage: '確かめ中' })] },
			],
			UserPromptSubmit: [{ hooks: [hook('remind-title-color.ts')] }],
			SessionStart: [{ hooks: [hook('session-start.ts', { command: cmd('session-start.ts', 'copy obsidian'), timeout: 45 })] }],
		},
		model: 'x',
	};
}

function put(value: Json | string): void {
	writeFileSync(settings, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
}

function call(args: string[] = [], opts: RunOptions = {}): { code: number; out: string } {
	const lines: string[] = [];
	const code = run(['--settings', settings, '--list', list, ...args], (s) => lines.push(s), opts);
	const out = lines.join('\n');
	assert.ok(!out.includes(MARKER), `設定の中の値が表示された: ${out}`);
	return { code, out };
}

const read = () => JSON.parse(readFileSync(settings, 'utf8').replace(/^\uFEFF/, '')) as Json;
const files = () => readdirSync(dir).sort();
const slow = { timeout: 60000 };

describe('register-hooks（足りないフックの登録だけを足す）', () => {
	beforeEach(() => {
		dir = join(base, String(++n));
		mkdirSync(dir, { recursive: true });
		settings = join(dir, 'settings.json');
		list = join(base, `list-${n}.json`);
		writeFileSync(list, JSON.stringify(LIST));
		put(full());
	});

	after(() => {
		// 先にリンクだけを外す。たどって本体を消さないため。
		// Windows のジャンクションはフォルダ、ほかの OS ではファイルとして外す
		for (const link of aliases) (process.platform === 'win32' ? rmdirSync : unlinkSync)(link);
		rmSync(base, { recursive: true, force: true });
	});

	test('引数なしでは、足す内容を見せるだけで、設定も控えも作らない', slow, () => {
		const before = readFileSync(settings);
		const r = call();
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /remind-choice-number\.ts/);
		assert.match(r.out, /添え中/);
		assert.deepEqual(readFileSync(settings), before);
		assert.deepEqual(files(), ['settings.json']);
	});

	test('--apply は、足りない登録だけを event の末尾に足し、ほかの値と並びを変えない', slow, () => {
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		const want = full();
		want.hooks.UserPromptSubmit.push({ hooks: [hook('remind-choice-number.ts', { statusMessage: '添え中' })] });
		assert.equal(readFileSync(settings, 'utf8'), JSON.stringify(want, null, 2) + '\n');
	});

	test('--apply は、書く前の中身を同じフォルダに控え、キーが入ることを知らせる', slow, () => {
		const before = readFileSync(settings);
		const r = call(['--apply']);
		const bak = files().filter((f) => f !== 'settings.json');
		assert.equal(bak.length, 1, bak.join());
		assert.deepEqual(readFileSync(join(dir, bak[0])), before);
		assert.ok(r.out.includes(bak[0]));
		assert.match(r.out, /API キー/);
	});

	test('2 回目の --apply は、バイト列も控えの数も変えない', slow, () => {
		call(['--apply']);
		const before = readFileSync(settings);
		const count = files().length;
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		assert.deepEqual(readFileSync(settings), before);
		assert.equal(files().length, count);
	});

	test('BOM・CRLF・タブの字下げ・末尾の改行なしを保つ', slow, () => {
		put('\uFEFF' + JSON.stringify(full(), null, '\t').replaceAll('\n', '\r\n'));
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		const text = readFileSync(settings, 'utf8');
		assert.ok(text.startsWith('\uFEFF{\r\n\t"env"'));
		assert.ok(text.endsWith('}'));
		assert.doesNotMatch(text, /[^\r]\n/);
		assert.equal(read().hooks.UserPromptSubmit.length, 2);
	});

	test('書き戻すと形が変わる設定（1 行の配列など）は、見るだけのときに知らせ、--apply では書かない', slow, () => {
		put(JSON.stringify(full(), null, 2).replace('"model": "x"', '"model": "x", "list": [1, 2]'));
		const before = readFileSync(settings);
		assert.match(call().out, /手で足す/);
		assert.equal(call(['--apply']).code, 1);
		assert.deepEqual(readFileSync(settings), before);
		assert.deepEqual(files(), ['settings.json']);
	});

	test('matcher だけ違う登録があれば、二重に足さずに知らせる', slow, () => {
		const s = full();
		s.hooks.PreToolUse[1].matcher = 'Bash';
		put(s);
		const r = call(['--apply']);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /⚠️ guard-bash-cd\.ts.*matcher/);
		assert.equal(read().hooks.PreToolUse.length, 2);
		// ほかの足りない分は足す
		assert.equal(read().hooks.UserPromptSubmit.length, 2);
	});

	test('別の event に同じスクリプトがあれば、足さずに知らせる', slow, () => {
		const s = full();
		s.hooks.Stop = [{ hooks: [hook('remind-choice-number.ts')] }];
		put(s);
		const r = call(['--apply']);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /⚠️ remind-choice-number\.ts.*event/);
		assert.equal(read().hooks.UserPromptSubmit.length, 1);
	});

	test('timeout・引数・statusMessage の違いは、項目の名前だけを知らせて変えない', slow, () => {
		const s = full();
		Object.assign(s.hooks.PreToolUse[1].hooks[0], { timeout: 99, statusMessage: MARKER, command: cmd('guard-bash-cd.ts', MARKER) });
		put(s);
		const r = call();
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /⚠️ guard-bash-cd\.ts.*引数.*timeout.*statusMessage/);
	});

	test('session-start.ts の引数は PC ごとに違ってよいので、知らせても終了コードは 0', slow, () => {
		const s = full();
		s.hooks.SessionStart[0].hooks[0].command = cmd('session-start.ts', 'copy');
		put(s);
		const r = call();
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /session-start\.ts.*PC ごと/);
	});

	test('同じ event に二重に登録されていれば知らせる', slow, () => {
		const s = full();
		s.hooks.UserPromptSubmit.push({ hooks: [hook('remind-title-color.ts')] });
		put(s);
		const r = call();
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /⚠️ remind-title-color\.ts.*二重/);
	});

	test('このフォルダを指すのに一覧に無い登録を知らせる', slow, () => {
		const s = full();
		s.hooks.Stop = [{ hooks: [hook('gone.ts')] }];
		put(s);
		const r = call();
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /⚠️ gone\.ts.*一覧に無い/);
	});

	test('消えたドライブを指す登録しか無いとき、足りないと数えず、何も足さずに止める', slow, () => {
		// subst のドライブが消えている間に流すと、全部を「無い」と数えて二重に足す恐れがある
		put(JSON.stringify(full(), null, 2).replaceAll(root, 'D:/dummy/no-such-repo') + '\n');
		const before = readFileSync(settings);
		const r = call(['--apply']);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /置き場/);
		assert.deepEqual(readFileSync(settings), before);
		assert.deepEqual(files(), ['settings.json']);
	});

	test('別の clone を指す登録があれば、何も足さずに止める', slow, () => {
		const clone = join(base, `clone-${n}`).replaceAll('\\', '/');
		mkdirSync(join(clone, DIR), { recursive: true });
		put(JSON.stringify(full(), null, 2).replaceAll(root, clone) + '\n');
		assert.equal(call(['--apply']).code, 1);
		assert.deepEqual(files(), ['settings.json']);
	});

	// subst のドライブと同じく、書き方は違うが実体は同じ置き場。どの PC でも流せるよう、ジャンクションで作る
	function alias(): string {
		const link = join(base, `alias-${n}`);
		symlinkSync(root, link, 'junction');
		aliases.push(link);
		return link.replaceAll('\\', '/');
	}
	test('既にある登録が別の書き方（subst のドライブ等）の置き場を使っていれば、同じ書き方で足す', slow, () => {
		const drive = alias();
		put(JSON.stringify(full(), null, 2).replaceAll(root, drive) + '\n');
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		assert.equal(read().hooks.UserPromptSubmit[1].hooks[0].command, cmd('remind-choice-number.ts', '', drive));
	});

	test('置き場の書き方が混ざっていても二重に足さず、混ざっていることを知らせる', slow, () => {
		const drive = alias();
		const s = full();
		s.hooks.UserPromptSubmit[0].hooks[0].command = cmd('remind-title-color.ts', '', drive);
		put(s);
		const r = call(['--apply']);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /混ざ/);
		assert.equal(read().hooks.UserPromptSubmit.length, 2);
		assert.equal(read().hooks.PreToolUse.length, 2);
	});

	test('hooks が無い設定には、hooks ごと足す', slow, () => {
		put({ model: 'x' });
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		assert.deepEqual(Object.keys(read()), ['model', 'hooks']);
		assert.equal(read().hooks.UserPromptSubmit.length, 2);
		assert.equal(read().hooks.SessionStart[0].hooks[0].command, cmd('session-start.ts', 'copy obsidian'));
	});

	test('設定が無い・空・壊れた JSON・hooks の形が違うときは、値を出さずに終了コード 1 で、何も作らない', slow, () => {
		const bad = ['', `{ "k": "${MARKER}" oops`, '[]', '{"hooks": null}', '{"hooks": []}', '{"hooks": {"Stop": {}}}', '{"hooks": {"Stop": [{}]}}'];
		for (const text of bad) {
			put(text);
			const r = call(['--apply']);
			assert.equal(r.code, 1, `${text}: ${r.out}`);
			assert.equal(readFileSync(settings, 'utf8'), text);
		}
		rmSync(settings);
		assert.equal(call(['--apply']).code, 1);
		assert.deepEqual(files(), []);
	});

	test('command の無い種類のフックは飛ばす', slow, () => {
		const s = full();
		s.hooks.Stop = [{ hooks: [{ type: 'prompt', prompt: MARKER }] }];
		put(s);
		assert.equal(call().code, 0);
	});

	test('disableAllHooks が true なら、登録しても動かないことを知らせる', slow, () => {
		put({ ...full(), disableAllHooks: true });
		assert.match(call().out, /disableAllHooks/);
	});

	test('読んだ後に設定が変わっていたら、書かずに止める', slow, () => {
		const other = JSON.stringify({ changed: true });
		const r = call(['--apply'], { beforeRename: () => writeFileSync(settings, other) });
		assert.equal(r.code, 1, r.out);
		assert.equal(readFileSync(settings, 'utf8'), other);
		// キーの入った控えと一時ファイルを残さない
		assert.deepEqual(files(), ['settings.json']);
	});

	test('名前の変更に失敗したら、元は無傷で、一時ファイルを残さない', slow, () => {
		const before = readFileSync(settings);
		const rename = () => {
			throw Object.assign(new Error(MARKER), { code: 'EPERM' });
		};
		const r = call(['--apply'], { rename });
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /EPERM/);
		assert.deepEqual(readFileSync(settings), before);
		// キーの入った控えと一時ファイルを残さない
		assert.deepEqual(files(), ['settings.json']);
	});

	test('設定がリンクなら、実体に書き、リンクはリンクのまま残す', slow, () => {
		const real = join(base, `real-${n}`);
		mkdirSync(real);
		writeFileSync(join(real, 's.json'), readFileSync(settings));
		rmSync(settings);
		symlinkSync(join(real, 's.json'), settings, 'file');
		assert.equal(call(['--apply']).code, 0);
		assert.ok(lstatSync(settings).isSymbolicLink());
		assert.equal(JSON.parse(readFileSync(join(real, 's.json'), 'utf8')).hooks.UserPromptSubmit.length, 2);
	});

	test('pending の項目は足さずに名前と課題の番号を知らせ、登録済みなら一覧を直すよう知らせる', slow, () => {
		writeFileSync(list, JSON.stringify([...LIST, { event: 'Stop', script: 'handoff-reminder.ts', timeout: 15, pending: 'i000000-01' }]));
		const r = call(['--apply']);
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /handoff-reminder\.ts.*i000000-01/);
		assert.equal(read().hooks.Stop, undefined);
		const s = read();
		s.hooks.Stop = [{ hooks: [hook('handoff-reminder.ts')] }];
		put(s);
		const r2 = call();
		assert.equal(r2.code, 0, r2.out);
		assert.match(r2.out, /handoff-reminder\.ts.*一覧を直す/);
	});

	test('一覧の誤り（知らない項目・無いスクリプト・重複・timeout の欠け）は、書く前に止める', slow, () => {
		const ok = LIST[1];
		const bad: unknown[] = [
			[{ ...ok, timout: 15 }],
			[{ ...ok, script: 'no-such.ts' }],
			[ok, ok],
			[{ event: 'Stop', script: 'handoff-reminder.ts' }],
			[{ ...ok, event: 'UserPromptSubmi' }],
			{},
			[],
		];
		for (const value of bad) {
			writeFileSync(list, JSON.stringify(value));
			const r = call(['--apply']);
			assert.equal(r.code, 1, JSON.stringify(value));
			assert.match(r.out, /❌ 一覧/);
			assert.deepEqual(files(), ['settings.json']);
		}
	});

	test('UTF-8 でない設定は、化けたまま書き戻さずに止める', slow, () => {
		const sjis = Buffer.concat([Buffer.from('{\n  "model": "'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from('"\n}\n')]);
		writeFileSync(settings, sjis);
		const r = call(['--apply']);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /UTF-8/);
		assert.deepEqual(readFileSync(settings), sjis);
		assert.deepEqual(files(), ['settings.json']);
	});

	test('読み取れない書き方で一覧のスクリプトを呼ぶ登録があれば、「無い」と数えず、何も足さずに止める', slow, () => {
		const odd = [
			`${cmd('guard-bash-cd.ts')} && ${cmd('remind-choice-number.ts')}`,
			`node '${root}/${DIR}/remind-choice-number.ts'`,
			`cd ${root}/${DIR} && node remind-choice-number.ts`,
			`node ${root.toUpperCase()}/TOOLS/80_ops/claude-hooks/Remind-Choice-Number.ts; exit 0`,
		];
		for (const command of odd) {
			const s = full();
			s.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command: `${command} ${MARKER}` }] });
			put(s);
			const before = readFileSync(settings);
			const r = call(['--apply']);
			assert.equal(r.code, 1, `${command}: ${r.out}`);
			assert.match(r.out, /UserPromptSubmit.*remind-choice-number\.ts/);
			assert.deepEqual(readFileSync(settings), before);
		}
	});

	test('正しい event に加えて別の event にもある登録を、1 回だけ知らせる', slow, () => {
		const s = full();
		s.hooks.Stop = [{ hooks: [hook('remind-title-color.ts')] }];
		put(s);
		const r = call();
		assert.equal(r.code, 1, r.out);
		assert.equal(r.out.match(/⚠️ remind-title-color\.ts/g)?.length, 1);
		assert.match(r.out, /Stop/);
	});

	test('matcher の "*" と "" は、matcher なしと同じに扱う', slow, () => {
		for (const matcher of ['', '*']) {
			const s = full();
			s.hooks.UserPromptSubmit[0].matcher = matcher;
			put(s);
			assert.equal(call().code, 0);
		}
	});

	test('一覧に無い欄 (async 等) が登録にあれば、欄の名前だけを知らせる', slow, () => {
		const s = full();
		s.hooks.UserPromptSubmit[0].hooks[0].async = MARKER;
		put(s);
		const r = call();
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /remind-title-color\.ts.*async/);
	});

	test('控えと同じ名前のファイルが既にあれば、それを消さずに止める', slow, () => {
		const r = call(['--apply'], { stamp: '20260101-000000' });
		assert.equal(r.code, 0, r.out);
		const bak = 'settings.json.bak-20260101-000000';
		const kept = readFileSync(join(dir, bak));
		put(full());
		assert.equal(call(['--apply'], { stamp: '20260101-000000' }).code, 1);
		assert.deepEqual(readFileSync(join(dir, bak)), kept);
		assert.deepEqual(read(), full());
	});

	test('リポジトリがホームの下にあれば、表示のパスを ~ に伏せる', slow, () => {
		const home = resolve(root, '..');
		const r = spawnSync('node', [join(root, 'tools/10_setup/register-hooks.ts'), '--settings', settings, '--list', list], { encoding: 'utf8', timeout: 30000, env: { ...process.env, USERPROFILE: home, HOME: home } });
		assert.equal(r.status, 0, r.stdout + r.stderr);
		assert.match(r.stdout, /~\/[^/]+\/tools\/80_ops/);
		assert.ok(!r.stdout.replaceAll('\\', '/').includes(root), r.stdout);
	});

	test('知らない引数・空の値は、何もせず終了コード 2', slow, () => {
		assert.equal(call(['--aply']).code, 2);
		assert.equal(call(['x']).code, 2);
		assert.equal(run(['--settings', '', '--apply'], () => {}), 2);
		assert.deepEqual(files(), ['settings.json']);
	});

	test('コマンドとして流しても、足す内容を見せて終わる', slow, () => {
		const r = spawnSync('node', [join(root, 'tools/10_setup/register-hooks.ts'), '--settings', settings], { encoding: 'utf8', timeout: 30000 });
		assert.equal(r.status, 1, r.stdout + r.stderr);
		assert.match(r.stdout, /足りない/);
		assert.ok(!(r.stdout + r.stderr).includes(MARKER));
	});
});

// フックを足したとき、一覧と資料に書き忘れると、ほかの PC で登録が漏れる
describe('登録の一覧（tools/10_setup/claude-hooks.json）と資料・フォルダの突き合わせ', () => {
	const entries = JSON.parse(readFileSync(join(root, 'tools/10_setup/claude-hooks.json'), 'utf8')) as Json[];
	const html = readFileSync(join(root, DIR, 'README.html'), 'utf8');
	const rows = html.split('\n').filter((l) => /<tr><td class="nowrap"><code>[\w-]+\.ts<\/code>/.test(l)).map((l) => ({
		script: l.match(/<code>([\w-]+\.ts)<\/code>/)![1],
		caller: l.match(/<td class="nowrap">([^\n]*?)<\/td><\/tr>/g)!.at(-1)!.replace(/^.*<td class="nowrap">/, '').replace(/<[^>]+>/g, ''),
	}));

	test('フォルダの .ts は、全部が資料の表に 1 行ずつある', () => {
		const inDir = readdirSync(join(root, DIR)).filter((f) => f.endsWith('.ts')).sort();
		assert.deepEqual(rows.map((r) => r.script).sort(), inDir);
	});

	test('資料の表の呼び出し元と matcher が、一覧と一致する（部品は一覧に無い）', () => {
		const fromReadme = rows.filter((r) => !r.caller.startsWith('（')).map((r) => {
			const m = r.caller.match(/^(\w+)(?:（matcher (.+)）)?$/);
			assert.ok(m, `呼び出し元が読めない: ${r.script} ${r.caller}`);
			return `${r.script} ${m[1]} ${m[2] ?? 'なし'}`;
		});
		assert.deepEqual(fromReadme.sort(), entries.map((e) => `${e.script} ${e.event} ${e.matcher ?? 'なし'}`).sort());
	});
});
