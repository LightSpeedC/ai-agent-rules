import '../tools/40_test/sandbox.ts';
import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 課題 i261107-02 (決定 511-A): skill を増やしたとき、PC ごとに手でリンクを張っていたため、Leo に 6 個足りなかった。足りない分だけを張る道具で揃える
// 本物のホームには触らない。元も置き先も tmp/ の下に作り、引数で渡す
// subst のドライブから流しても、試験の材料は実体のパスで作る
const root = realpathSync.native(resolve(import.meta.dirname, '..'));
const tool = join(root, 'tools/10_setup/link-skills.ts');
const base = join(root, 'tmp', `link-skills-test-${process.pid}-${Date.now()}`);
let n = 0;
let src = '';
let dest = '';

function addSkill(name: string): void {
	mkdirSync(join(src, name), { recursive: true });
	writeFileSync(join(src, name, 'SKILL.md'), `# ${name}\n`);
}

function run2(args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; file?: string } = {}) {
	const r = spawnSync('node', [opts.file ?? tool, ...args], { cwd: opts.cwd, env: opts.env, timeout: 15000, encoding: 'utf8' });
	return { status: r.status, out: r.stdout + r.stderr };
}

function run(...extra: string[]) {
	return run2(['--src', src, '--dest', dest, ...extra]);
}

describe('link-skills（足りない skill のリンクだけを張る）', () => {
	beforeEach(() => {
		const dir = join(base, String(++n));
		src = join(dir, 'skills');
		dest = join(dir, 'home', 'skills');
		addSkill('light-a');
		addSkill('light-b');
	});

	after(() => {
		rmSync(base, { recursive: true, force: true });
	});

	test('置き先のフォルダが無くても作り、全部のリンクを実体のパスで張る', { timeout: 30000 }, () => {
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.deepEqual(readdirSync(dest).sort(), ['light-a', 'light-b']);
		assert.ok(lstatSync(join(dest, 'light-a')).isSymbolicLink());
		assert.equal(resolve(readlinkSync(join(dest, 'light-a'))), realpathSync.native(join(src, 'light-a')));
		assert.equal(readFileSync(join(dest, 'light-b', 'SKILL.md'), 'utf8'), '# light-b\n');
	});

	test('足りない分だけを張り、張ってあるリンクと light- 以外の skill には触らない', { timeout: 30000 }, () => {
		mkdirSync(join(dest, 'other'), { recursive: true });
		writeFileSync(join(dest, 'other', 'SKILL.md'), 'x');
		symlinkSync(join(src, 'light-a'), join(dest, 'light-a'), 'dir');
		// 作成日時は、消して作り直しても引き継がれることがあるため、ファイルの番号で比べる
		const ino = () => lstatSync(join(dest, 'light-a'), { bigint: true }).ino;
		const before = ino();
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.equal(ino(), before);
		assert.equal(readFileSync(join(dest, 'other', 'SKILL.md'), 'utf8'), 'x');
		assert.ok(existsSync(join(dest, 'light-b', 'SKILL.md')));
		assert.match(r.out, /張った: 1 個/);
	});

	test('2 回流しても同じ結果で、2 回目は 1 個も張らない', { timeout: 30000 }, () => {
		run();
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.match(r.out, /張った: 0 個/);
	});

	test('--dry-run は、足りない名前を出すだけで何も作らない', { timeout: 30000 }, () => {
		const r = run('--dry-run');
		assert.equal(r.status, 0, r.out);
		assert.match(r.out, /light-a/);
		assert.match(r.out, /light-b/);
		assert.equal(existsSync(dest), false);
	});

	test('別の場所を指すリンク・切れたリンク・本物のフォルダは変えずに知らせ、残りは張って終了コード 1', { timeout: 30000 }, () => {
		addSkill('light-c');
		addSkill('light-d');
		const elsewhere = join(src, '..', 'elsewhere');
		mkdirSync(elsewhere);
		mkdirSync(join(dest, 'light-c'), { recursive: true });
		writeFileSync(join(dest, 'light-c', 'SKILL.md'), '手で置いた');
		symlinkSync(elsewhere, join(dest, 'light-a'), 'dir');
		symlinkSync(join(src, 'gone'), join(dest, 'light-b'), 'dir');
		const r = run();
		assert.equal(r.status, 1, r.out);
		for (const name of ['light-a', 'light-b', 'light-c']) assert.match(r.out, new RegExp(`⚠️ ${name}`));
		assert.equal(resolve(readlinkSync(join(dest, 'light-a'))), resolve(elsewhere));
		assert.equal(resolve(readlinkSync(join(dest, 'light-b'))), resolve(join(src, 'gone')));
		assert.equal(readFileSync(join(dest, 'light-c', 'SKILL.md'), 'utf8'), '手で置いた');
		assert.ok(existsSync(join(dest, 'light-d', 'SKILL.md')));
	});

	test('元に無くなった light- のリンクが残っていたら、消さずに知らせる', { timeout: 30000 }, () => {
		mkdirSync(dest, { recursive: true });
		symlinkSync(join(src, 'light-old'), join(dest, 'light-old'), 'dir');
		const r = run();
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /⚠️ light-old/);
		assert.ok(lstatSync(join(dest, 'light-old')).isSymbolicLink());
	});

	test('置き先そのものが元のフォルダへのリンクなら、揃っていると数える', { timeout: 30000 }, () => {
		mkdirSync(join(dest, '..'), { recursive: true });
		symlinkSync(realpathSync.native(src), dest, 'dir');
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.match(r.out, /そのまま: 2 個/);
	});

	test('元の skill 自体がリンクでも、2 回目に自分の張ったリンクを知らせない', { timeout: 30000 }, () => {
		const real = join(src, '..', 'real-c');
		mkdirSync(real);
		writeFileSync(join(real, 'SKILL.md'), 'c');
		symlinkSync(real, join(src, 'light-c'), 'dir');
		assert.equal(run().status, 0);
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.match(r.out, /そのまま: 3 個/);
	});

	test('SKILL.md の無いフォルダは張らない', { timeout: 30000 }, () => {
		mkdirSync(join(src, 'light-empty'));
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.deepEqual(readdirSync(dest).sort(), ['light-a', 'light-b']);
	});

	test('元に skill が 1 個も無ければ、成功にせず終了コード 1', { timeout: 30000 }, () => {
		rmSync(src, { recursive: true });
		mkdirSync(src);
		const r = run();
		assert.equal(r.status, 1);
		// 道具が無い・落ちたときの 1 と区別する
		assert.match(r.out, /SKILL\.md を持つ light-\* が無い/);
		assert.equal(existsSync(dest), false);
	});

	test('知らない引数・値の無い引数・空の値は、何も作らず終了コード 2', { timeout: 60000 }, () => {
		assert.equal(run('--dryrun').status, 2);
		assert.equal(run('--dest').status, 2);
		assert.equal(existsSync(dest), false);
		// 未設定の変数を渡すと空になる。いまのフォルダと読んで、そこへ張らない
		const cwd = join(src, '..', 'cwd');
		mkdirSync(cwd);
		assert.equal(run2(['--src', src, '--dest', ''], { cwd }).status, 2);
		assert.equal(run2(['--src', '', '--dest', dest], { cwd }).status, 2);
		assert.deepEqual(readdirSync(cwd), []);
	});

	test('worktree の中の道具を --src なしで流すと、張らずに止める（worktree を消すとリンクが切れるため）', { timeout: 30000 }, () => {
		const wt = join(src, '..', 'wt');
		mkdirSync(join(wt, 'tools', '10_setup'), { recursive: true });
		mkdirSync(join(wt, 'skills', 'light-a'), { recursive: true });
		writeFileSync(join(wt, 'skills', 'light-a', 'SKILL.md'), 'x');
		writeFileSync(join(wt, '.git'), 'gitdir: x\n');
		const copy = join(wt, 'tools', '10_setup', 'link-skills.ts');
		copyFileSync(tool, copy);
		const r = run2(['--dest', dest], { file: copy });
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /worktree/);
		assert.equal(existsSync(dest), false);
	});

	test('--dry-run でも、要確認があれば終了コード 1', { timeout: 30000 }, () => {
		mkdirSync(dest, { recursive: true });
		symlinkSync(join(src, 'gone'), join(dest, 'light-a'), 'dir');
		assert.equal(run('--dry-run').status, 1);
	});

	test('自分で置いた light- のフォルダ（リンクでないもの）は、元に無くても知らせない', { timeout: 30000 }, () => {
		mkdirSync(join(dest, 'light-mine'), { recursive: true });
		const r = run();
		assert.equal(r.status, 0, r.out);
		assert.doesNotMatch(r.out, /light-mine/);
	});

	test('置き先・元がフォルダでなければ、例外で落ちず終了コード 1 で、ホームのパスは ~ に伏せる', { timeout: 60000 }, () => {
		const home = join(src, '..', 'home');
		mkdirSync(home);
		writeFileSync(dest, 'ファイル');
		// 大小の違う書き方でも伏せる
		const env = { ...process.env, USERPROFILE: process.platform === 'win32' ? home.toUpperCase() : home, HOME: home };
		const cases = [
			['--src', src, '--dest', dest],
			['--src', dest, '--dest', join(home, 'x')],
		];
		for (const args of cases) {
			const r = run2(args, { env });
			assert.equal(r.status, 1, r.out);
			assert.match(r.out, /~\/skills/);
			assert.ok(!r.out.replaceAll('\\', '/').toLowerCase().includes(home.replaceAll('\\', '/').toLowerCase()), r.out);
			assert.doesNotMatch(r.out, /\n\s+at /);
		}
		assert.equal(readFileSync(dest, 'utf8'), 'ファイル');
		// --dest を付け忘れてパスだけを渡すと、引数の誤りの文にそのパスが入る
		const r = run2([join(home, 'x')], { env });
		assert.equal(r.status, 2, r.out);
		assert.ok(!r.out.replace(/\\+/g, '/').toLowerCase().includes(home.replaceAll('\\', '/').toLowerCase()), r.out);
	});

	// subst のドライブは再起動で消える。実体で張り、subst を指す既存のリンクは「揃っている」と数えない
	const drive = ['W:', 'T:'].map((d) => `${d}/ai-agent-rules`).find((d) => {
		try {
			return realpathSync.native(d) === realpathSync.native(root) && realpathSync(d) !== realpathSync(root);
		} catch {
			return false;
		}
	});
	test('元を subst のドライブで渡しても、実体のパスで張る', { timeout: 30000, skip: drive ? false : 'このリポジトリを指す subst のドライブが無い' }, () => {
		const r = run2(['--src', src.replace(root, drive!), '--dest', dest]);
		assert.equal(r.status, 0, r.out);
		assert.equal(resolve(readlinkSync(join(dest, 'light-a'))), realpathSync.native(join(src, 'light-a')));
	});

	test('subst のドライブを指す既存のリンクは、変えずに知らせる', { timeout: 30000, skip: drive ? false : 'このリポジトリを指す subst のドライブが無い' }, () => {
		mkdirSync(dest, { recursive: true });
		const via = resolve(join(src.replace(root, drive!), 'light-a'));
		symlinkSync(via, join(dest, 'light-a'), 'dir');
		const r = run();
		assert.equal(r.status, 1, r.out);
		assert.match(r.out, /⚠️ light-a/);
		assert.equal(resolve(readlinkSync(join(dest, 'light-a'))), via);
	});
});
