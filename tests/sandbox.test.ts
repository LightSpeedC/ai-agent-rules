import { SANDBOX, SANDBOX_DIRS, SANDBOX_UNSET } from '../tools/40_test/sandbox.ts';
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compare, snapshot, type Places } from '../tools/40_test/real-places.ts';

// 課題 i261227-01: フックと道具は、置き場の指定が無いと本物 (~/.claude・一時フォルダの印・このリポジトリの etc/) を使う。
// 試験の書き手が指定を忘れても本物に書かないよう、全部の試験が最初に sandbox.ts を読み、既定の置き場を tmp/ の下へ向ける
const root = resolve(import.meta.dirname, '..');
const files = (dir: string) => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`);
const slow = { timeout: 60000 };

describe('試験用の置き場 (sandbox.ts)', () => {
	// 1 本だけ流したときも守れるよう、ランチャでなく試験のファイルが自分で読む
	test('すべての試験が、最初の import で sandbox.ts を読む', () => {
		const tests = [...files('tests'), ...files('tools')].filter((f) => f.endsWith('.test.ts'));
		assert.ok(tests.length >= 27, `試験のファイルが少ない: ${tests.length}`);
		const missing = tests.filter((f) => {
			const first = readFileSync(join(root, f), 'utf8').split('\n').find((l) => l.startsWith('import '));
			return !/^import (?:\{[^}]+\} from )?'[./]+(?:tools\/)?40_test\/sandbox\.ts';/.test(first ?? '');
		});
		assert.deepEqual(missing, []);
	});

	// 新しいフックが置き場の環境変数を増やしたとき、sandbox.ts への書き忘れを見つける
	test('tools/ が読む環境変数は、すべて sandbox.ts が扱う', () => {
		const sources = files('tools').filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('tools/40_test/'));
		const names = new Set(sources.flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1])));
		assert.ok(names.size >= 10, `環境変数が少ない: ${names.size}`);
		const known = [...SANDBOX_DIRS, ...SANDBOX_UNSET] as string[];
		assert.deepEqual([...names].filter((n) => !known.includes(n)), []);
	});

	test('env を渡し忘れた子のプロセスも、試験用の置き場を受け取る', slow, () => {
		const names = [...SANDBOX_DIRS, ...SANDBOX_UNSET];
		const r = spawnSync('node', ['-e', `console.log(JSON.stringify(${JSON.stringify(names)}.map((n) => process.env[n] ?? null)))`], { encoding: 'utf8', timeout: 15000 });
		const values = JSON.parse(r.stdout) as (string | null)[];
		names.forEach((name, i) => {
			if ((SANDBOX_UNSET as readonly string[]).includes(name)) assert.equal(values[i], null, name);
			else assert.ok(values[i]?.startsWith(SANDBOX), `${name}: ${values[i]}`);
		});
		assert.ok(SANDBOX.startsWith(join(root, 'tmp')), SANDBOX);
	});

	test('link-skills.ts は、--dest を忘れても本物の ~/.claude/skills を見ない', slow, () => {
		const r = spawnSync('node', [join(root, 'tools/10_setup/link-skills.ts'), '--dry-run', '--src', join(root, 'skills')], { encoding: 'utf8', timeout: 15000 });
		// 本物を見ると、張ってあるリンクの数だけ「揃っている」が出る。試験用の置き場は空なので、全部が足りない
		const skills = readdirSync(join(root, 'skills')).filter((n) => n.startsWith('light-')).length;
		assert.equal(r.status, 0, r.stdout + r.stderr);
		assert.match(r.stdout, new RegExp(`足りない: ${skills} 個 / そのまま: 0 個`), r.stdout);
	});

	test('register-hooks.ts は、--settings を忘れても本物の settings.json を見ない', slow, () => {
		const r = spawnSync('node', [join(root, 'tools/10_setup/register-hooks.ts')], { encoding: 'utf8', timeout: 15000 });
		assert.equal(r.status, 1, r.stdout + r.stderr);
		// worktree の中では、設定を見る前に止まる
		const inWorktree = lstatSync(join(root, '.git')).isFile();
		assert.match(r.stdout, inWorktree ? /worktree の中/ : /設定のファイルが無い: .*test-sandbox/, r.stdout);
	});
});

// run-tests.cmd が ps1 の失敗を捨てて 0 を返していたため、試験が落ちても、呼んだ側は成功と読めた
describe('ランチャ (run-tests.cmd) の終了コード', { skip: process.platform !== 'win32' }, () => {
	test('ps1 の終了コードを、そのまま返す', slow, () => {
		const dir = mkdtempSync(join(root, 'tmp/launcher-test-'));
		try {
			copyFileSync(join(root, 'tools/40_test/run-tests.cmd'), join(dir, 'run-tests.cmd'));
			for (const code of [0, 1]) {
				writeFileSync(join(dir, 'run-tests.ps1'), `exit ${code}\r\n`);
				const r = spawnSync('cmd.exe', ['/d', '/c', '.\\run-tests.cmd', 'nopause'], { cwd: dir, encoding: 'utf8', timeout: 30000 });
				assert.equal(r.status, code, r.stdout + r.stderr);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('試験の前後の比較 (real-places.ts)', () => {
	mkdirSync(join(root, 'tmp'), { recursive: true });
	const base = mkdtempSync(join(root, 'tmp/real-places-test-'));
	after(() => rmSync(base, { recursive: true, force: true }));

	function make(name: string): Places {
		const dir = join(base, name);
		const places = { settings: join(dir, 'claude/settings.json'), skills: join(dir, 'claude/skills'), projects: join(dir, 'claude/projects'), jsonl: join(dir, 'jsonl'), denyLogs: join(dir, 'deny') };
		for (const d of [places.skills, join(places.projects, 'p'), places.jsonl, places.denyLogs]) mkdirSync(d, { recursive: true });
		writeFileSync(places.settings, '{}');
		return places;
	}

	test('変わっていなければ、不合格も知らせも無い', () => {
		const p = make('same');
		const before = snapshot(p);
		assert.deepEqual(compare(before, snapshot(p), p), { failures: [], notes: [] });
	});

	test('settings.json の中身が変わったら不合格。中身は表示しない', () => {
		const p = make('settings');
		const before = snapshot(p);
		writeFileSync(p.settings, '{"x":"dummy-0123456789"}');
		const r = compare(before, snapshot(p), p);
		assert.equal(r.failures.length, 1);
		assert.match(r.failures[0], /settings\.json/);
		assert.doesNotMatch(JSON.stringify(r), /dummy-0123456789/);
	});

	test('settings.json が消えた・skills のリンクが増えたら不合格', () => {
		const p = make('skills');
		const before = snapshot(p);
		rmSync(p.settings);
		symlinkSync(base, join(p.skills, 'light-x'), 'junction');
		assert.equal(compare(before, snapshot(p), p).failures.length, 2);
	});

	// 動いているセッションの Stop フックも、会話ログを写す。元のログがあるものは、試験のせいにしない
	test('会話ログの写しは、元のログが無い名前が増えたときだけ不合格', () => {
		const p = make('jsonl');
		writeFileSync(join(p.jsonl, 'old.jsonl'), 'x');
		const before = snapshot(p);
		writeFileSync(join(p.projects, 'p', 'live.jsonl'), 'x');
		writeFileSync(join(p.jsonl, 'live.jsonl'), 'x');
		assert.deepEqual(compare(before, snapshot(p), p).failures, []);
		writeFileSync(join(p.jsonl, 'a.jsonl'), 'AAA\n');
		const r = compare(before, snapshot(p), p);
		assert.equal(r.failures.length, 1);
		assert.match(r.failures[0], /a\.jsonl/);
	});

	test('skills のリンク先だけが変わっても不合格。控えにリンク先を書かない', () => {
		const p = make('relink');
		symlinkSync(p.jsonl, join(p.skills, 'light-x'), 'junction');
		const before = snapshot(p);
		assert.doesNotMatch(JSON.stringify(before), /relink/);
		rmSync(join(p.skills, 'light-x'), { recursive: true });
		symlinkSync(p.denyLogs, join(p.skills, 'light-x'), 'junction');
		assert.deepEqual(compare(before, snapshot(p), p).failures, ['skills が変わった: light-x']);
	});

	test('プロジェクトのフォルダがジャンクションでも、元のログを見つける', () => {
		const p = make('junction');
		const before = snapshot(p);
		const real = join(base, 'junction-real');
		mkdirSync(real);
		writeFileSync(join(real, 'live.jsonl'), 'x');
		symlinkSync(real, join(p.projects, 'linked'), 'junction');
		writeFileSync(join(p.jsonl, 'live.jsonl'), 'x');
		assert.deepEqual(compare(before, snapshot(p), p).failures, []);
	});

	test('コマンドの終了コードは、同じなら 0、変わったら 1、引数の誤りは 2。読めなければ、パスもスタックも出さず 1', slow, () => {
		const p = make('cli');
		const claude = resolve(p.settings, '..');
		const saved = join(base, 'cli.json');
		const cli = (...args: string[]) => {
			const r = spawnSync('node', [join(root, 'tools/40_test/real-places.ts'), ...args], { encoding: 'utf8', timeout: 15000, env: { ...process.env, CLAUDE_CONFIG_DIR: claude } });
			return { status: r.status, out: r.stdout + r.stderr };
		};
		assert.equal(cli('save', saved).status, 0);
		assert.equal(cli('compare', saved).status, 0);
		writeFileSync(p.settings, '{"x":1}');
		assert.equal(cli('compare', saved).status, 1);
		assert.equal(cli('compare').status, 2);
		rmSync(p.settings);
		mkdirSync(p.settings);
		const broken = cli('compare', saved);
		assert.equal(broken.status, 1);
		assert.match(broken.out, /❌ 途中で止まった/);
		assert.doesNotMatch(broken.out, /\n\s+at |real-places-test-/);
	});

	// Antigravity のフックは「<会話の ID>-<元の名前>.jsonl」で写し、元は ~/.claude/projects に無い
	test('Antigravity の会話ログの写しが増えたら、不合格にせず知らせる', () => {
		const p = make('antigravity');
		const before = snapshot(p);
		writeFileSync(join(p.jsonl, '01234567-89ab-cdef-0123-456789abcdef-transcript.jsonl'), 'x');
		const r = compare(before, snapshot(p), p);
		assert.deepEqual(r.failures, []);
		assert.equal(r.notes.length, 1);
	});

	// 英文で止めた記録は、動いているセッションも書く。見分けられないので、知らせるだけにする
	test('英文で止めた記録が増えたら、不合格にせず知らせる', () => {
		const p = make('deny');
		const before = snapshot(p);
		writeFileSync(join(p.denyLogs, 'x.json'), '{}');
		const r = compare(before, snapshot(p), p);
		assert.deepEqual(r.failures, []);
		assert.equal(r.notes.length, 1);
	});
});
